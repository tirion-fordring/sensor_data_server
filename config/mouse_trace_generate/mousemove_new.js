'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout:sleep } = require('node:timers/promises');
const electron = require('electron');
const { writeJsonBatch } = require('./mouse-simulator');

const TIMELINE_TYPES = new Set([
    'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click',
]);
const POINTER_TYPES = new Set(['pointerdown', 'pointerup']);
const MOUSE_TYPES = new Set(['mousemove', 'mousedown', 'mouseup', 'click']);
const FIRST_MOVE_LIMIT = 20;
const SCHEMA_VERSION = 1;

function normalizeReplayData(input) {
    let value = input;
    if (typeof value === 'string') {
        try { value = JSON.parse(value); }
        catch (error) { throw new TypeError(`轨迹 JSON 解析失败：${error.message}`); }
    }

    if (value && !Array.isArray(value) && value.full) value = value.full;
    if (value && !Array.isArray(value)) {
        if (Array.isArray(value.timeline)) value = value.timeline;
        else if (Array.isArray(value.mouseEvents)) value = value.mouseEvents;
    }
    if (!Array.isArray(value)) throw new TypeError('轨迹必须是事件数组或包含 timeline/mouseEvents 的对象');

    const events = [];
    let previousOffset = -1;
    for (const source of value) {
        const compact = Array.isArray(source);
        const offset = compact ? source[0] : source?.offset;
        const type = compact ? source[1] : source?.type;
        const pageX = compact ? source[2] : source?.pageX ?? source?.x;
        const pageY = compact ? source[3] : source?.pageY ?? source?.y;
        if (POINTER_TYPES.has(type)) continue;
        if (!MOUSE_TYPES.has(type)) throw new TypeError(`不支持的回放事件：${String(type)}`);
        if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(pageX)
            || !Number.isFinite(pageY)) throw new TypeError('轨迹事件的时间或坐标无效');
        const normalizedOffset = Math.floor(offset);
        if (normalizedOffset < previousOffset) throw new TypeError('轨迹事件时间顺序无效');
        previousOffset = normalizedOffset;
        events.push({
            offset:normalizedOffset,
            type,
            pageX:Math.trunc(pageX),
            pageY:Math.trunc(pageY),
        });
    }
    if (!events.length) throw new TypeError('轨迹中没有可回放的鼠标事件');
    return {
        events,
        duration:events[events.length - 1].offset,
        clicks:events.filter(event => event.type === 'click').length,
    };
}

function cloneTimeline(rows) {
    return rows.map(row => ({ ...row }));
}

function cloneRows(rows) {
    return rows.map(row => row.slice());
}

function createPointerAwareRecording({ now = () => performance.now() } = {}) {
    let timeline = [], mouseEvents = [], pointerEvents = [];
    let first = null, startedAt = null, lastTime = null;
    let status = 'idle', reason = null, phase = 'ready';
    let completedClicks = 0, totalMoves = 0, segmentMoves = 0, pointerCount = 0;

    const snapshot = () => ({
        schemaVersion: SCHEMA_VERSION,
        completedClicks,
        pointerCount,
        timeline: cloneTimeline(timeline),
        mouseEvents: cloneRows(mouseEvents),
        pointerEvents: cloneRows(pointerEvents),
    });
    const abort = why => {
        if (status === 'recording') {
            status = 'aborted';
            reason = why;
        }
        return null;
    };
    const validPoint = event => event && Number.isFinite(event.pageX)
        && Number.isFinite(event.pageY);
    const leftButton = event => event.button === undefined || event.button === 0;
    const leftButtons = event => event.buttons === undefined || (event.buttons & ~1) === 0;

    return {
        start() {
            if (status === 'recording') return false;
            timeline = []; mouseEvents = []; pointerEvents = []; first = null;
            startedAt = null; lastTime = null; status = 'recording'; reason = null;
            phase = 'ready'; completedClicks = 0; totalMoves = 0; segmentMoves = 0;
            pointerCount = 0;
            return true;
        },
        record(type, event) {
            if (status !== 'recording') return null;
            const time = now();
            if (!TIMELINE_TYPES.has(type) || !validPoint(event) || !Number.isFinite(time)
                || (lastTime !== null && time < lastTime)) return abort('invalid-event');
            if (!leftButton(event) || !leftButtons(event)) return abort('non-left-button');
            if (POINTER_TYPES.has(type)
                && (event.pointerType !== 'mouse' || event.isPrimary === false)) {
                return abort('non-primary-mouse-pointer');
            }

            startedAt ??= time;
            lastTime = time;
            const offset = Math.floor(time - startedAt);
            const pageX = Math.trunc(event.pageX);
            const pageY = Math.trunc(event.pageY);
            const row = {
                offset, type, pageX, pageY,
                button: Number.isFinite(event.button) ? event.button : 0,
                buttons: Number.isFinite(event.buttons) ? event.buttons : 0,
                isTrusted: event.isTrusted === true,
            };
            if (POINTER_TYPES.has(type)) {
                row.pointerId = Number.isFinite(event.pointerId) ? event.pointerId : -1;
                row.pointerType = event.pointerType;
                row.isPrimary = event.isPrimary !== false;
                row.pressure = Number.isFinite(event.pressure) ? event.pressure : 0;
                row.width = Number.isFinite(event.width) ? event.width : 0;
                row.height = Number.isFinite(event.height) ? event.height : 0;
            } else if (Number.isFinite(event.detail)) {
                row.detail = event.detail;
            }

            if (type === 'mousemove') {
                totalMoves++;
                segmentMoves++;
                if (completedClicks === 0 && totalMoves > FIRST_MOVE_LIMIT) {
                    return abort('first-move-limit');
                }
            } else {
                const transitions = {
                    pointerdown: ['ready', 'pointerdown'],
                    mousedown: ['pointerdown', 'mousedown'],
                    pointerup: ['mousedown', 'pointerup'],
                    mouseup: ['pointerup', 'mouseup'],
                    click: ['mouseup', 'ready'],
                };
                const transition = transitions[type];
                if (!transition || phase !== transition[0]) return abort('invalid-sequence');
                phase = transition[1];
                if (POINTER_TYPES.has(type)) pointerCount++;
            }

            timeline.push(row);
            const compact = [offset, type, pageX, pageY];
            if (MOUSE_TYPES.has(type)) mouseEvents.push(compact);
            else pointerEvents.push(compact);

            if (type === 'click') {
                completedClicks++;
                if (completedClicks === 1) {
                    first = snapshot();
                    segmentMoves = 0;
                } else if (completedClicks === 2) {
                    status = 'complete';
                } else {
                    return abort('invalid-sequence');
                }
            }
            return { ...row };
        },
        cancel(why = 'cancelled') {
            return abort(why);
        },
        getState() {
            return { status, reason, completedClicks, totalMoves, segmentMoves,
                pointerCount, phase };
        },
        getResult() {
            return { first:first ? {
                ...first,
                timeline:cloneTimeline(first.timeline),
                mouseEvents:cloneRows(first.mouseEvents),
                pointerEvents:cloneRows(first.pointerEvents),
            } : null, full:snapshot() };
        },
    };
}

function validatePointerAwareResult(result) {
    if (!result || !result.first || !result.full) {
        throw new TypeError('需要第一次点击和累计完整快照');
    }
    for (const [name, snapshot] of Object.entries(result)) {
        if (!snapshot || snapshot.schemaVersion !== SCHEMA_VERSION
            || !Array.isArray(snapshot.timeline) || !Array.isArray(snapshot.mouseEvents)
            || !Array.isArray(snapshot.pointerEvents)) {
            throw new TypeError(`${name} 快照格式无效`);
        }
    }
    if (result.first.completedClicks !== 1 || result.full.completedClicks !== 2) {
        throw new TypeError('点击边界无效');
    }
    if (result.first.timeline.length > result.full.timeline.length
        || JSON.stringify(result.full.timeline.slice(0, result.first.timeline.length))
            !== JSON.stringify(result.first.timeline)) {
        throw new TypeError('第一次点击必须是累计时间线的精确前缀');
    }

    let time = 0;
    const recorder = createPointerAwareRecording({ now:() => time });
    recorder.start();
    for (const row of result.full.timeline) {
        if (!row || !Number.isSafeInteger(row.offset) || row.offset < time
            || !TIMELINE_TYPES.has(row.type)) throw new TypeError('时间线事件无效');
        time = row.offset;
        recorder.record(row.type, row);
        if (recorder.getState().status === 'aborted') throw new TypeError('Pointer/Mouse 事件顺序无效');
    }
    if (recorder.getState().status !== 'complete'
        || JSON.stringify(recorder.getResult()) !== JSON.stringify(result)) {
        throw new TypeError('快照内容与事件时间线不一致');
    }
    return result;
}

async function savePointerAwareFiles(directory, result, names) {
    validatePointerAwareResult(result);
    await fs.promises.mkdir(directory, { recursive:true });
    const paths = {
        firstPath:path.join(directory, names.first),
        fullPath:path.join(directory, names.full),
    };
    const { cleanupWarnings } = await writeJsonBatch([
        [paths.firstPath, result.first],
        [paths.fullPath, result.full],
    ]);
    if (cleanupWarnings.length) paths.cleanupWarnings = cleanupWarnings;
    return paths;
}

function savePointerAwareRecording(directory, result) {
    return savePointerAwareFiles(directory, result, {
        first:'mouseclick-first-new.json',
        full:'mouseclick-full-new.json',
    });
}

function saveGeneratedRecording(directory, result) {
    return savePointerAwareFiles(directory, result, {
        first:'mouseclick-first-new.json',
        full:'mouseclick-full-new.json',
    });
}

function createOutputStorage(defaultDirectory,
    { pickRecordingDirectory, pickGeneratedDirectory }) {
    let recordingDirectory = defaultDirectory;
    let generatedDirectory = defaultDirectory;
    return {
        getRecordingDirectory: () => recordingDirectory,
        getGeneratedDirectory: () => generatedDirectory,
        async chooseRecordingDirectory() {
            const selection = await pickRecordingDirectory(recordingDirectory);
            if (selection) recordingDirectory = selection;
            return recordingDirectory;
        },
        async chooseGeneratedDirectory() {
            const selection = await pickGeneratedDirectory(generatedDirectory);
            if (selection) generatedDirectory = selection;
            return generatedDirectory;
        },
        saveRecording: result => savePointerAwareRecording(recordingDirectory, result),
        saveGenerated: result => saveGeneratedRecording(generatedDirectory, result),
    };
}

const html = String.raw`<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Pointer/Mouse 事件采集</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:24px;background:#f4f6f8;color:#1f2937;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}main{width:100%}h1{margin:0 0 8px;font-size:24px}p{color:#64748b}#board{position:relative;height:max(240px,calc(100vh - 390px));overflow:hidden;background:#fff;border:1px solid #cbd5e1;border-radius:10px;touch-action:none}.toolbar{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;align-items:center}button{padding:8px 14px;border:1px solid #94a3b8;border-radius:7px;background:#fff;cursor:pointer}button:disabled{cursor:not-allowed;opacity:.45}#start{background:#2563eb;border-color:#2563eb;color:#fff}#replay{background:#059669;border-color:#059669;color:#fff}#status{font-weight:700}#replayInfo{min-height:20px;margin:-5px 0 10px;color:#475569;font-size:13px}#fileInput{display:none}textarea{width:100%;height:220px;padding:12px;background:#0f172a;color:#dbeafe;border:0;border-radius:8px;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}#replayCanvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}#replayCursor{display:none;position:absolute;z-index:4;width:16px;height:16px;margin:-8px 0 0 -8px;border:3px solid #0369a1;border-radius:50%;background:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.25);pointer-events:none}#replayCursor.down{background:#f97316;border-color:#c2410c;transform:scale(.72)}.click-mark{position:absolute;z-index:3;width:24px;height:24px;margin:-12px 0 0 -12px;border:2px solid #ef4444;border-radius:50%;color:#991b1b;background:rgba(254,202,202,.65);font:700 11px/20px system-ui;text-align:center;pointer-events:none;animation:clickPulse .45s ease-out}@keyframes clickPulse{from{transform:scale(.35);opacity:.2}to{transform:scale(1);opacity:1}}
#replayLayer{position:absolute;top:0;left:0;transform-origin:top left;pointer-events:none}
#generationLayer{position:absolute;inset:0;pointer-events:none}
#generationLayer svg{display:block;width:100%;height:100%}
#generatedLead,#generatedLine{fill:none;stroke:#7c3aed;stroke-width:3;stroke-linecap:round}
#generatedDot{fill:#7c3aed;stroke:#fff;stroke-width:2}
#generatedDot.pressed{fill:#d97706;r:8px}
.route-endpoint circle{stroke-width:2;fill:#fff;stroke:currentColor}
.route-endpoint text{fill:currentColor;stroke:#fff;stroke-width:3;paint-order:stroke;font-size:14px;font-weight:700;text-anchor:middle}
#generatedStart{color:#047857}#generatedEnd{color:#b91c1c}
.generated-click{color:#b45309}
#recordingLocation,#generatedLocation,#generatedSaveStatus{color:#475569;overflow-wrap:anywhere}
#generate{background:#7c3aed;border-color:#7c3aed;color:#fff}
#generateDuration{width:5.5em}#generationControls input,#generationControls select{font:inherit}
</style>
</head><body><main><h1>Pointer/Mouse 事件采集</h1><p>可手动采集、回放已有 JSON，或生成并保存随机鼠标轨迹。</p>
<div id="board"><div id="replayLayer" hidden><canvas id="replayCanvas"></canvas><div id="replayCursor"></div></div>
<div id="generationLayer" hidden>
<svg id="generationSvg" role="img" aria-label="随机路线的起点、终点和绘制进度">
<path id="generatedLead"></path>
<path id="generatedLine"></path>
<g id="generatedStart" class="route-endpoint"><circle r="8"></circle><text y="-14">起点</text></g>
<g id="generatedEnd" class="route-endpoint"><circle r="8"></circle><text y="-14">终点</text></g>
<g id="generatedClickFirst" class="route-endpoint generated-click" visibility="hidden"><circle r="10"></circle><text y="25">点击 1</text></g>
<g id="generatedClickSecond" class="route-endpoint generated-click" visibility="hidden"><circle r="10"></circle><text y="25">点击 2</text></g>
<circle id="generatedDot" r="5"></circle>
</svg></div></div>
<div class="toolbar"><button id="start" type="button">开始采集</button><button id="openFile" type="button">打开轨迹 JSON</button><input id="fileInput" type="file" accept=".json,application/json"><button id="replay" type="button" disabled>开始回放</button><span id="status">等待开始</span></div>
<div id="replayInfo">可以在下方粘贴 JSON，或打开已有轨迹文件。</div>
<div class="toolbar"><button id="chooseRecordingDirectory" type="button" disabled>选择采集目录</button><span id="recordingLocation" role="status">正在读取采集目录…</span></div>
<div id="generationControls" class="toolbar" role="group" aria-label="生成轨迹">
<label>总时长（秒） <input id="generateDuration" type="number" placeholder="随机" min="1" max="7" step="any"></label>
<label>起终点距离 <select id="generateDistance"><option value="random">随机</option><option value="near">近</option><option value="medium">中</option><option value="far">远</option></select></label>
<button id="generate" type="button">生成轨迹</button>
<span>1–7 秒，留空随机。完成后自动保存 first/full。</span>
</div>
<div class="toolbar"><button id="chooseGeneratedDirectory" type="button" disabled>选择生成目录</button><span id="generatedLocation" role="status">正在读取生成目录…</span><span id="generatedSaveStatus" role="status"></span></div>
<textarea id="output" spellcheck="false" placeholder="粘贴轨迹 JSON：支持四列数组、timeline、mouseEvents，以及包含 first/full 的完整对象。"></textarea>
</main>
<script>
const board=document.querySelector('#board');
const start=document.querySelector('#start');
const openFile=document.querySelector('#openFile');
const chooseRecordingDirectory=document.querySelector('#chooseRecordingDirectory');
const recordingLocation=document.querySelector('#recordingLocation');
const fileInput=document.querySelector('#fileInput');
const replay=document.querySelector('#replay');
const status=document.querySelector('#status');
const replayInfo=document.querySelector('#replayInfo');
const output=document.querySelector('#output');
const replayLayer=document.querySelector('#replayLayer');
const replayCanvas=document.querySelector('#replayCanvas');
const replayCursor=document.querySelector('#replayCursor');
const generate=document.querySelector('#generate');
const generateDuration=document.querySelector('#generateDuration');
const generateDistance=document.querySelector('#generateDistance');
const chooseGeneratedDirectory=document.querySelector('#chooseGeneratedDirectory');
const generatedLocation=document.querySelector('#generatedLocation');
const generationLayer=document.querySelector('#generationLayer');
const generationSvg=document.querySelector('#generationSvg');
const generatedLead=document.querySelector('#generatedLead');
const generatedLine=document.querySelector('#generatedLine');
const generatedStart=document.querySelector('#generatedStart');
const generatedEnd=document.querySelector('#generatedEnd');
const generatedClickFirst=document.querySelector('#generatedClickFirst');
const generatedClickSecond=document.querySelector('#generatedClickSecond');
const generatedDot=document.querySelector('#generatedDot');
const generatedSaveStatus=document.querySelector('#generatedSaveStatus');
let active=false,armed=false,saving=false,replaying=false,replayFrame=0,replayPlan=null;
let generationFrame=null,choosingRecordingDirectory=true,choosingGeneratedDirectory=true;
const payload=e=>({pageX:e.pageX,pageY:e.pageY,button:e.button,buttons:e.buttons,detail:e.detail,isTrusted:e.isTrusted,pointerId:e.pointerId,pointerType:e.pointerType,isPrimary:e.isPrimary,pressure:e.pressure,width:e.width,height:e.height});
const render=()=>{const result=window.pointerRecorder.getResult();output.value=JSON.stringify(result,null,2);return result};

function fitReplayLayer(){
    if(replayLayer.hidden)return;
    const width=replayLayer.clientWidth,height=replayLayer.clientHeight;
    if(!width||!height)return;
    const scale=Math.min(board.clientWidth/width,board.clientHeight/height);
    const x=(board.clientWidth-width*scale)/2,y=(board.clientHeight-height*scale)/2;
    replayLayer.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
}
new ResizeObserver(fitReplayLayer).observe(board);

function clearReplayVisual(){
    cancelAnimationFrame(replayFrame);
    replayFrame=0;
    replayCursor.style.display='none';
    replayCursor.classList.remove('down');
    replayLayer.querySelectorAll('.click-mark').forEach(node=>node.remove());
    replayLayer.hidden=true;
    const context=replayCanvas.getContext('2d');
    context.clearRect(0,0,replayCanvas.width,replayCanvas.height);
}
function stopReplay(message){
    const wasReplaying=replaying;
    replaying=false;
    clearReplayVisual();
    replay.textContent='开始回放';
    if(message&&wasReplaying)status.textContent=message;
}
function describePlan(plan,label){
    replayInfo.textContent=(label?label+' · ':'')+plan.events.length+' 个事件 · '+plan.duration+' ms · '+plan.clicks+' 次点击';
}
function prepareReplay(text,label){
    stopGeneration();
    stopReplay();
    setRecordingActive(false);
    armed=false;
    try{
        replayPlan=window.pointerRecorder.normalizeReplay(text);
        replay.disabled=false;
        describePlan(replayPlan,label);
        status.textContent='轨迹已载入，点击“开始回放”';
        return true;
    }catch(error){
        replayPlan=null;
        replay.disabled=true;
        replayInfo.textContent='轨迹读取失败：'+error.message;
        status.textContent='轨迹格式无效';
        return false;
    }
}
function fitReplayEvents(events){
    const width=board.clientWidth,height=board.clientHeight,padding=28;
    const xs=events.map(event=>event.pageX),ys=events.map(event=>event.pageY);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
    const spanX=maxX-minX,spanY=maxY-minY;
    const scale=Math.min(spanX?Math.max(1,width-padding*2)/spanX:Infinity,spanY?Math.max(1,height-padding*2)/spanY:Infinity);
    const safeScale=Number.isFinite(scale)?scale:1;
    const drawnWidth=spanX*safeScale,drawnHeight=spanY*safeScale;
    const originX=(width-drawnWidth)/2-minX*safeScale;
    const originY=(height-drawnHeight)/2-minY*safeScale;
    return events.map(event=>({...event,x:event.pageX*safeScale+originX,y:event.pageY*safeScale+originY}));
}
function addClickMark(event,index){
    const mark=document.createElement('span');
    mark.className='click-mark';
    mark.style.left=event.x+'px';
    mark.style.top=event.y+'px';
    mark.textContent=String(index);
    replayLayer.appendChild(mark);
}
function startReplay(plan){
    stopGeneration();
    stopReplay();
    setRecordingActive(false);
    armed=false;
    replaying=true;
    replay.textContent='停止回放';
    status.textContent='正在回放…';
    const ratio=window.devicePixelRatio||1,width=board.clientWidth,height=board.clientHeight;
    replayLayer.style.width=width+'px';
    replayLayer.style.height=height+'px';
    replayLayer.hidden=false;
    fitReplayLayer();
    replayCanvas.width=Math.round(width*ratio);
    replayCanvas.height=Math.round(height*ratio);
    const context=replayCanvas.getContext('2d');
    context.setTransform(ratio,0,0,ratio,0,0);
    context.strokeStyle='#0ea5e9';
    context.lineWidth=2;
    context.lineCap='round';
    context.lineJoin='round';
    const events=fitReplayEvents(plan.events);
    let eventIndex=0,clickIndex=0,lastMove=null;
    const startedAt=performance.now();
    replayCursor.style.display='block';
    const applyEvent=event=>{
        replayCursor.style.left=event.x+'px';
        replayCursor.style.top=event.y+'px';
        if(event.type==='mousemove'){
            if(lastMove){context.beginPath();context.moveTo(lastMove.x,lastMove.y);context.lineTo(event.x,event.y);context.stroke()}
            lastMove=event;
        }else if(event.type==='mousedown')replayCursor.classList.add('down');
        else if(event.type==='mouseup')replayCursor.classList.remove('down');
        else if(event.type==='click')addClickMark(event,++clickIndex);
    };
    const tick=now=>{
        if(!replaying)return;
        const elapsed=now-startedAt;
        while(eventIndex<events.length&&events[eventIndex].offset<=elapsed)applyEvent(events[eventIndex++]);
        if(eventIndex>=events.length){
            replaying=false;
            replay.textContent='重新回放';
            replayCursor.classList.remove('down');
            status.textContent='回放完成：'+events.length+' 个事件 · '+clickIndex+' 次点击';
            return;
        }
        replayFrame=requestAnimationFrame(tick);
    };
    replayFrame=requestAnimationFrame(tick);
}

function setRecordingActive(value){
    active=value;
    generate.disabled=active||saving||choosingRecordingDirectory||choosingGeneratedDirectory;
    const choosing=choosingRecordingDirectory||choosingGeneratedDirectory;
    chooseRecordingDirectory.disabled=active||saving||choosing||generationFrame!==null;
    chooseGeneratedDirectory.disabled=active||saving||choosing||generationFrame!==null;
}

const updateRecordingLocation=directory=>{
    recordingLocation.textContent='采集目录：'+directory;
};
window.pointerRecorder.getRecordingDirectory().then(updateRecordingLocation,error=>{
    recordingLocation.textContent='读取采集目录失败：'+error.message;
}).finally(()=>{
    choosingRecordingDirectory=false;
    setRecordingActive(active);
});
chooseRecordingDirectory.addEventListener('click',async()=>{
    choosingRecordingDirectory=true;
    setRecordingActive(active);
    try{
        updateRecordingLocation(await window.pointerRecorder.chooseRecordingDirectory());
    }catch(error){
        recordingLocation.textContent='选择采集目录失败：'+error.message;
    }finally{
        choosingRecordingDirectory=false;
        setRecordingActive(active);
    }
});
const updateGeneratedLocation=directory=>{
    generatedLocation.textContent='生成目录：'+directory;
};
window.pointerRecorder.getGeneratedDirectory().then(updateGeneratedLocation,error=>{
    generatedLocation.textContent='读取生成目录失败：'+error.message;
}).finally(()=>{
    choosingGeneratedDirectory=false;
    setRecordingActive(active);
});
chooseGeneratedDirectory.addEventListener('click',async()=>{
    choosingGeneratedDirectory=true;
    setRecordingActive(active);
    try{
        updateGeneratedLocation(await window.pointerRecorder.chooseGeneratedDirectory());
    }catch(error){
        generatedLocation.textContent='选择生成目录失败：'+error.message;
    }finally{
        choosingGeneratedDirectory=false;
        setRecordingActive(active);
    }
});

// The generator records the same points that are painted by the SVG animation.
const distanceBands={near:[.04,.16],medium:[.22,.39],far:[.45,.90]};
const randomBetween=(min,max)=>min+Math.random()*(max-min);
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

function chooseEndpoints(mode,area){
    const bands=Object.values(distanceBands);
    const band=distanceBands[mode]||bands[Math.floor(Math.random()*bands.length)];
    const inset=Math.min(62,area.shortSide*.22);
    const width=area.width-2*inset,height=area.height-2*inset;
    const distance=randomBetween(...band)*Math.max(width,height);
    let dx=width>=height?distance:0,dy=width>=height?0:distance;
    for(let attempt=0;attempt<32;attempt++){
        const angle=randomBetween(0,Math.PI*2);
        const x=distance*Math.cos(angle),y=distance*Math.sin(angle);
        if(Math.abs(x)<=width&&Math.abs(y)<=height){dx=x;dy=y;break}
    }
    const a={x:inset+Math.max(0,-dx)+randomBetween(0,width-Math.abs(dx)),
        y:inset+Math.max(0,-dy)+randomBetween(0,height-Math.abs(dy))};
    return [a,{x:a.x+dx,y:a.y+dy}];
}

function drawRouteShape(a,b,area){
    const {width,height,edge,shortSide}=area;
    const spanX=width-2*edge,spanY=height-2*edge;
    const xAt=fraction=>edge+spanX*fraction,yAt=fraction=>edge+spanY*fraction;
    const randomX=(lo,hi)=>xAt(randomBetween(lo,hi)),randomY=(lo,hi)=>yAt(randomBetween(lo,hi));
    const xy=(x,y)=>clamp(x,edge,width-edge)+','+clamp(y,edge,height-edge);
    const startPoint=xy(a.x,a.y),endPoint=xy(b.x,b.y);
    const length=Math.hypot(b.x-a.x,b.y-a.y);
    const ux=(b.x-a.x)/length,uy=(b.y-a.y)/length;
    const side=Math.random()<.5?-1:1;
    const departure=shortSide*randomBetween(.22,.39);
    const away=xy(a.x-ux*departure,a.y-uy*departure);
    const kind=Math.floor(randomBetween(0,3));
    if(kind===0){
        // A lopsided drawing loop with a pinched side and one unrounded elbow.
        const rx=spanX*randomBetween(.15,.27),ry=spanY*randomBetween(.29,.41);
        const cx=randomBetween(xAt(.02)+rx,xAt(.98)-rx);
        const cy=randomBetween(yAt(.02)+ry,yAt(.98)-ry);
        const at=(x,y)=>xy(cx+rx*x,cy+side*ry*y);
        const seam=at(1,.08);
        const crest=at(randomBetween(-.44,-.16),-1);
        const heel=at(randomBetween(.19,.55),1);
        return 'M '+startPoint+' C '+away+' '+at(1,.56)+' '+seam+
            ' C '+at(.95,-.55)+' '+at(.53,-.94)+' '+crest+
            ' C '+at(-.83,-1.07)+' '+at(-.99,-.55)+' '+at(-1,-.26)+
            ' L '+at(-.72,.48)+' Q '+at(-.39,1.06)+' '+heel+
            ' C '+at(.73,1.02)+' '+at(1,.48)+' '+seam+
            ' Q '+at(1.21,-.18)+' '+endPoint;
    }
    if(kind===1){
        // Reach toward the far side of the board, then break sharply back in.
        const across=a.x<width/2?1:-1,vertical=a.y<height/2?1:-1;
        const turnX=across>0?randomX(.82,.97):randomX(.03,.18);
        const turnY=vertical>0?randomY(.79,.96):randomY(.04,.21);
        const hookX=turnX-across*spanX*randomBetween(.06,.13);
        const hookY=turnY-vertical*spanY*randomBetween(.07,.18);
        return 'M '+startPoint+' C '+away+' '+xy(turnX-across*spanX*.15,turnY+vertical*spanY*.08)+' '+xy(turnX,turnY)+
            ' L '+xy(hookX,hookY)+' Q '+xy(hookX-across*spanX*.22,b.y-vertical*spanY*.27)+' '+endPoint;
    }
    // Visit widely spaced corners instead of staying in the A–B corridor.
    const across=a.x<width/2?-1:1;
    const nearX=across<0?randomX(.03,.15):randomX(.85,.97);
    const farX=across<0?randomX(.85,.97):randomX(.03,.15);
    const nearY=side>0?randomY(.05,.19):randomY(.81,.95);
    const farY=side>0?randomY(.81,.95):randomY(.05,.19);
    return 'M '+startPoint+' Q '+xy(a.x-across*spanX*.11,a.y-side*spanY*.41)+' '+xy(nearX,nearY)+
        ' L '+xy(nearX-across*spanX*randomBetween(.04,.09),nearY+side*spanY*.08)+
        ' C '+xy(nearX-across*spanX*.27,nearY+side*spanY*.27)+' '+xy(farX+across*spanX*.16,farY-side*spanY*.24)+' '+xy(farX,farY)+
        ' Q '+xy(farX-across*spanX*.045,farY+side*spanY*.19)+' '+endPoint;
}

const generatedFirstMoveLimit=17;
let generatedFirstMoves=0,generatedFirstPressed=false,generatedFirstClicked=false;
let generatedSecondPressed=false,generatedSecondClicked=false;

function resetGeneratedRecording(){
    generatedFirstMoves=0;
    generatedFirstPressed=false;
    generatedFirstClicked=false;
    generatedSecondPressed=false;
    generatedSecondClicked=false;
    window.pointerRecorder.startGenerated();
}

function generatedEvent(point,buttons=0,extra={}){
    const rect=board.getBoundingClientRect();
    return {
        pageX:Math.trunc(window.scrollX+rect.left+board.clientLeft+point.x),
        pageY:Math.trunc(window.scrollY+rect.top+board.clientTop+point.y),
        button:0,buttons,isTrusted:false,...extra,
    };
}

function recordGeneratedMove(point,elapsed,force=false){
    if(!generatedFirstClicked&&generatedFirstMoves>=generatedFirstMoveLimit-1&&!force)return;
    window.pointerRecorder.recordGenerated('mousemove',generatedEvent(point),Math.floor(elapsed));
    if(!generatedFirstClicked)generatedFirstMoves++;
}

function recordGeneratedDown(point,elapsed){
    const offset=Math.floor(elapsed);
    window.pointerRecorder.recordGenerated('pointerdown',generatedEvent(point,1,{
        pointerId:1,pointerType:'mouse',isPrimary:true,pressure:.5,width:1,height:1,
    }),offset);
    window.pointerRecorder.recordGenerated('mousedown',generatedEvent(point,1),offset);
}

function recordGeneratedUpAndClick(point,elapsed){
    const offset=Math.floor(elapsed);
    window.pointerRecorder.recordGenerated('pointerup',generatedEvent(point,0,{
        pointerId:1,pointerType:'mouse',isPrimary:true,pressure:0,width:1,height:1,
    }),offset);
    window.pointerRecorder.recordGenerated('mouseup',generatedEvent(point),offset);
    window.pointerRecorder.recordGenerated('click',generatedEvent(point,0,{detail:1}),offset);
}

async function saveCompletedGeneration(){
    const result=window.pointerRecorder.getGeneratedResult();
    saving=true;
    setRecordingActive(active);
    generatedSaveStatus.textContent='正在保存生成轨迹…';
    try{
        const paths=await window.pointerRecorder.saveGenerated(result);
        generatedSaveStatus.textContent='已保存：'+paths.firstPath+'；'+paths.fullPath;
        status.textContent='生成与保存完成：'+paths.firstPath+'；'+paths.fullPath;
    }catch(error){
        generatedSaveStatus.textContent='生成轨迹保存失败：'+error.message;
        status.textContent='生成完成，但保存失败：'+error.message;
    }finally{
        saving=false;
        setRecordingActive(active);
    }
}

function stopGeneration(message){
    const wasGenerating=generationFrame!==null;
    if(wasGenerating)cancelAnimationFrame(generationFrame);
    generationFrame=null;
    if(wasGenerating)window.pointerRecorder.cancelGenerated('stopped');
    generationLayer.hidden=true;
    generate.textContent='生成轨迹';
    if(message)status.textContent=message;
    setRecordingActive(active);
}

const easeDrawing=t=>t*t*(3-2*t);

function createSweepPace(sweepSeconds){
    // Choose drawing beats once per animation. Any hold uses part of the same time budget.
    const count=Math.floor(randomBetween(2,6));
    const pauseAfter=Math.random()<.35?Math.floor(randomBetween(0,count-1)):-1;
    const hold=pauseAfter<0?0:Math.min(randomBetween(.08,.20)/sweepSeconds,.18);
    const beats=[];
    for(let i=0;i<count;i++){
        beats.push({time:randomBetween(1,2.2),distance:randomBetween(1.8,3.1)});
        if(i<count-1){
            if(i===pauseAfter)beats.push({time:0,distance:0});
            beats.push({time:randomBetween(.36,.82),distance:randomBetween(.06,.16)});
        }
    }
    const timeScale=(1-hold)/beats.reduce((sum,beat)=>sum+beat.time,0);
    const distanceScale=1/beats.reduce((sum,beat)=>sum+beat.distance,0);
    let time=0,distance=0;
    const segments=beats.map((beat,index)=>{
        const from=time,origin=distance;
        time+=beat.time===0?hold:beat.time*timeScale;
        distance+=beat.distance*distanceScale;
        const last=index===beats.length-1;
        return {from,to:last?1:time,origin,end:last?1:distance};
    });
    return t=>{
        if(t<=0)return 0;
        if(t>=1)return 1;
        const segment=segments.find(part=>t<=part.to);
        if(!segment)return 1;
        const fraction=easeDrawing((t-segment.from)/(segment.to-segment.from));
        return segment.origin+(segment.end-segment.origin)*fraction;
    };
}

function startGeneration(duration){
    if(replaying)stopReplay();
    else clearReplayVisual();
    armed=false;
    generatedSaveStatus.textContent='';
    resetGeneratedRecording();
    const width=board.clientWidth,height=board.clientHeight;
    if(!width||!height)return;
    const shortSide=Math.min(width,height);
    const area={width,height,shortSide,edge:Math.min(28,shortSide*.115)};
    // Keep a running drawing stable during resize, then plan the next one in the new viewport.
    generationSvg.setAttribute('viewBox','0 0 '+width+' '+height);
    const [a,b]=chooseEndpoints(generateDistance.value,area);
    const angle=Math.atan2(a.y-b.y,a.x-b.x)+randomBetween(-.8,.8);
    const hop=Math.min(randomBetween(18,25),shortSide*.08);
    const first={x:a.x+hop*Math.cos(angle),y:a.y+hop*Math.sin(angle)};
    const coords=p=>p.x+' '+p.y;
    generatedLead.setAttribute('d','M '+coords(a)+' Q '+
        ((a.x+first.x)/2-6*Math.sin(angle))+' '+((a.y+first.y)/2+6*Math.cos(angle))+' '+coords(first));
    generatedLine.setAttribute('d',drawRouteShape(first,b,area));
    for(const [marker,point] of [[generatedStart,a],[generatedEnd,b],
        [generatedClickFirst,first],[generatedClickSecond,b]]){
        marker.setAttribute('transform','translate('+coords(point)+')');
    }
    generationLayer.hidden=false;
    const leadLength=generatedLead.getTotalLength();
    const length=generatedLine.getTotalLength();
    generatedLead.setAttribute('stroke-dasharray',leadLength);
    generatedLine.setAttribute('stroke-dasharray',length);
    // Phase boundaries control the drawing and marker paint only.
    const firstArrival=.24,firstRelease=.36,secondArrival=.88;
    const sweepSpan=secondArrival-firstRelease;
    const sweepProgress=createSweepPace(duration*sweepSpan);
    const paint=(progress,elapsed)=>{
        const lead=leadLength*easeDrawing(Math.min(progress/firstArrival,1));
        const sweepTime=clamp((progress-firstRelease)/sweepSpan,0,1);
        const traversed=length*sweepProgress(sweepTime);
        generatedLead.setAttribute('stroke-dashoffset',leadLength-lead);
        generatedLine.setAttribute('stroke-dashoffset',length-traversed);
        let point;
        if(progress===0)point=a;
        else if(progress<firstArrival)point=generatedLead.getPointAtLength(lead);
        else if(progress<=firstRelease)point=first;
        else if(progress>=secondArrival)point=b;
        else point=generatedLine.getPointAtLength(traversed);
        generatedDot.setAttribute('cx',point.x);
        generatedDot.setAttribute('cy',point.y);
        generatedDot.classList.toggle('pressed',
            (progress>=firstArrival&&progress<firstRelease)||(progress>=secondArrival&&progress<1));
        generatedClickFirst.setAttribute('visibility',progress>=firstRelease?'visible':'hidden');
        generatedClickSecond.setAttribute('visibility',progress===1?'visible':'hidden');
        if(progress<firstArrival){
            recordGeneratedMove(point,elapsed);
            return;
        }
        if(!generatedFirstPressed){
            recordGeneratedMove(first,elapsed,true);
            recordGeneratedDown(first,elapsed);
            generatedFirstPressed=true;
        }
        if(progress<firstRelease)return;
        if(!generatedFirstClicked){
            recordGeneratedUpAndClick(first,elapsed);
            generatedFirstClicked=true;
        }
        if(progress<secondArrival){
            recordGeneratedMove(point,elapsed);
            return;
        }
        if(!generatedSecondPressed){
            recordGeneratedMove(b,elapsed);
            recordGeneratedDown(b,elapsed);
            generatedSecondPressed=true;
        }
        if(progress<1)return;
        if(!generatedSecondClicked){
            recordGeneratedUpAndClick(b,elapsed);
            generatedSecondClicked=true;
        }
    };
    paint(0,0);
    generate.textContent='停止生成';
    const distance=Math.round(Math.hypot(b.x-a.x,b.y-a.y));
    const detail=' 秒 · 起终点直线距离 '+distance+' 画板单位';
    status.textContent='生成中：0 / '+duration+detail;
    const startedAt=performance.now();
    const tick=now=>{
        const elapsed=Math.max(0,now-startedAt);
        const progress=Math.min(elapsed/(duration*1000),1);
        paint(progress,elapsed);
        if(progress===1){
            generationFrame=null;
            generate.textContent='重新生成';
            status.textContent='生成完成，正在保存：'+duration+detail+' · 2 次画板点击';
            setRecordingActive(active);
            void saveCompletedGeneration();
            return;
        }
        status.textContent='生成中：'+(Math.floor(elapsed/100)/10)+' / '+duration+detail;
        generationFrame=requestAnimationFrame(tick);
    };
    generationFrame=requestAnimationFrame(tick);
    setRecordingActive(active);
}

generate.addEventListener('click',()=>{
    if(active||saving)return;
    if(generationFrame!==null){stopGeneration('生成已停止');return}
    const useRandom=generateDuration.value===''&&!generateDuration.validity.badInput;
    if(!generateDuration.validity.valid||(!useRandom&&!Number.isFinite(generateDuration.valueAsNumber))){
        status.textContent='请输入 1 至 7 秒的时长，或留空随机';
        generateDuration.focus();
        return;
    }
    const duration=useRandom?Math.round(randomBetween(1,7)*10)/10:generateDuration.valueAsNumber;
    startGeneration(duration);
});

start.addEventListener('click',()=>{stopGeneration();stopReplay();replayPlan=null;replay.disabled=true;setRecordingActive(false);armed=true;output.value='';replayInfo.textContent='录制准备完成；空格前的鼠标事件不会保存。';status.textContent='等待空格键：按下空格后开始采集';start.textContent='重新开始'});
window.addEventListener('keydown',e=>{if(!armed||e.repeat||(e.code!=='Space'&&e.key!==' '))return;e.preventDefault();armed=false;window.pointerRecorder.start();setRecordingActive(true);status.textContent='采集中：请在白色区域内完成两次点击';render()});
openFile.addEventListener('click',()=>fileInput.click());
fileInput.addEventListener('change',async()=>{const file=fileInput.files&&fileInput.files[0];if(!file)return;try{output.value=await file.text();prepareReplay(output.value,file.name)}catch(error){status.textContent='文件读取失败：'+error.message}});
output.addEventListener('input',()=>{stopReplay();replayPlan=null;replay.disabled=!output.value.trim();replayInfo.textContent=output.value.trim()?'已输入 JSON，点击“开始回放”进行解析。':'可以在此粘贴 JSON，或打开已有轨迹文件。'});
replay.addEventListener('click',()=>{if(replaying){stopReplay('回放已停止');return}if(!replayPlan&&!prepareReplay(output.value,'粘贴文本'))return;startReplay(replayPlan)});
for(const type of ['mousemove','pointerdown','mousedown','pointerup','mouseup','click'])board.addEventListener(type,async e=>{
    if(!active)return;
    window.pointerRecorder.record(type,payload(e));
    const state=window.pointerRecorder.getState();
    const result=render();
    status.textContent='移动 '+state.totalMoves+' · Pointer '+state.pointerCount+' · 完整点击 '+state.completedClicks;
    if(state.status==='aborted'){
        setRecordingActive(false);
        status.textContent='采集终止：'+state.reason;
    }else if(state.status==='complete'){
        saving=true;
        setRecordingActive(false);
        status.textContent='正在保存…';
        try{
            const paths=await window.pointerRecorder.save(result);
            status.textContent='保存完成：'+paths.firstPath+'；'+paths.fullPath;
        }catch(error){
            status.textContent='保存失败：'+error.message;
        }finally{
            saving=false;
            setRecordingActive(active);
        }
    }
});
</script></body></html>`;

const isNodeLauncher = typeof electron === 'string';
const { app, BrowserWindow, contextBridge, dialog, ipcMain, ipcRenderer } = isNodeLauncher ? {} : electron;
const GENERATED_RESULT_PREFIX = 'MOUSE_TRACE_RESULT:';
const GENERATED_ERROR_PREFIX = 'MOUSE_TRACE_ERROR:';
const GENERATED_WORKER_FLAG = '--generated-return-worker';
const outputArgument = process.argv.indexOf('--output-dir');
const outputDirectory = outputArgument < 0 ? path.resolve(__dirname, '../data')
    : path.resolve(process.argv[outputArgument + 1] || '.');
const storageByWindow = new WeakMap();

function normalizeGenerationOptions(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new TypeError('生成参数必须是对象');
    }
    const duration = options.duration == null ? null : options.duration;
    if (duration !== null && (!Number.isFinite(duration) || duration < 1 || duration > 7)) {
        throw new TypeError('duration 必须是 1～7 的有限数字或 null');
    }
    const distance = options.distance ?? 'random';
    if (!['random', 'near', 'medium', 'far'].includes(distance)) {
        throw new TypeError('distance 必须是 random、near、medium 或 far');
    }
    const integer = (value, fallback, name, min, max) => {
        const normalized = value ?? fallback;
        if (!Number.isInteger(normalized) || normalized < min || normalized > max) {
            throw new TypeError(`${name} 必须是 ${min}～${max} 的整数`);
        }
        return normalized;
    };
    return {
        duration,
        distance,
        windowWidth:integer(options.windowWidth, 1100, 'windowWidth', 320, 8192),
        windowHeight:integer(options.windowHeight, 850, 'windowHeight', 320, 8192),
        timeoutMs:integer(options.timeoutMs, 15000, 'timeoutMs', 1000, 60000),
    };
}

function runGeneratedTraceWorker(options) {
    if (!isNodeLauncher) {
        return Promise.reject(new Error('generateTrace 只能从普通 Node.js 进程调用'));
    }
    const args = [
        __filename,
        GENERATED_WORKER_FLAG,
        '--generated-distance', options.distance,
        '--generated-window-width', String(options.windowWidth),
        '--generated-window-height', String(options.windowHeight),
    ];
    if (options.duration !== null) {
        args.push('--generated-duration', String(options.duration));
    }
    return new Promise((resolve, reject) => {
        const child = spawn(electron, args, { stdio:['ignore', 'pipe', 'pipe'] });
        let settled = false;
        let stdout = '';
        let stderr = '';
        let timeout;
        const finish = (action, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            action(value);
        };
        const acceptLine = line => {
            if (line.startsWith(GENERATED_RESULT_PREFIX)) {
                try {
                    const result = JSON.parse(line.slice(GENERATED_RESULT_PREFIX.length));
                    validatePointerAwareResult(result);
                    finish(resolve, result);
                } catch (error) {
                    child.kill('SIGTERM');
                    finish(reject, error);
                }
            } else if (line.startsWith(GENERATED_ERROR_PREFIX)) {
                try {
                    const value = JSON.parse(line.slice(GENERATED_ERROR_PREFIX.length));
                    finish(reject, new Error(value.message || '隐藏生成窗口返回未知错误'));
                } catch (error) {
                    child.kill('SIGTERM');
                    finish(reject, error);
                }
            }
        };
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            stdout += chunk;
            const lines = stdout.split(/\r?\n/);
            stdout = lines.pop();
            for (const line of lines) acceptLine(line);
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.once('error', error => finish(reject, error));
        child.once('exit', code => {
            if (stdout) acceptLine(stdout);
            if (!settled) {
                const detail = stderr.trim();
                finish(reject, new Error(`隐藏生成进程退出，代码 ${code ?? 'null'}${detail ? `：${detail}` : ''}`));
            }
        });
        timeout = setTimeout(() => {
            child.kill('SIGTERM');
            finish(reject, new Error(`生成轨迹超时（${options.timeoutMs} ms）`));
        }, options.timeoutMs);
    });
}

function generateTrace(options) {
    try {
        const normalized = normalizeGenerationOptions(options);
        return runGeneratedTraceWorker(normalized);
    } catch (error) {
        return Promise.reject(error);
    }
}

function generatedArgument(name) {
    const index = process.argv.indexOf(name);
    return index < 0 ? null : process.argv[index + 1];
}

function parseGeneratedWorkerOptions() {
    const duration = generatedArgument('--generated-duration');
    return normalizeGenerationOptions({
        duration:duration === null ? null : Number(duration),
        distance:generatedArgument('--generated-distance') ?? 'random',
        windowWidth:Number(generatedArgument('--generated-window-width') ?? 1100),
        windowHeight:Number(generatedArgument('--generated-window-height') ?? 850),
    });
}

function writeGeneratedWorkerMessage(prefix, value, done) {
    process.stdout.write(prefix + JSON.stringify(value) + '\n', done);
}

function failGeneratedWorker(error) {
    const message = error instanceof Error ? error.message : String(error);
    writeGeneratedWorkerMessage(GENERATED_ERROR_PREFIX, { message }, () => app.exit(1));
}

const generatedReturnWorker = process.argv.includes(GENERATED_WORKER_FLAG);
let generatedWorkerResultSent = false;
let generatedWorkerWatchdog = null;

function getWindowStorage(event) {
    const storage = storageByWindow.get(event.sender);
    if (!storage || event.senderFrame !== event.sender.mainFrame) {
        throw new Error('只有采集工具窗口可以访问保存设置');
    }
    return storage;
}

async function verifyGeneratedVisuals(contents) {
    const result = await contents.executeJavaScript(`(async () => {
        const byId = id => document.getElementById(id);
        const check = (ok, message) => { if (!ok) throw new Error(message); };
        const waitFor = async condition => {
            const deadline = performance.now() + 2500;
            while (!condition()) {
                check(performance.now() < deadline, '等待画板状态超时');
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        };
        const statusText = () => byId('status').textContent;
        const generate = byId('generate');
        check(generate, '缺少生成轨迹按钮');
        const chooseGeneratedDirectory = byId('chooseGeneratedDirectory');
        check(chooseGeneratedDirectory, '缺少生成目录按钮');
        await waitFor(() => !chooseGeneratedDirectory.disabled);
        const generatedDirectory = await window.pointerRecorder.getGeneratedDirectory();
        check(byId('generatedLocation').textContent.includes(generatedDirectory),
            '生成目录没有显示');
        const duration = byId('generateDuration');
        const distance = byId('generateDistance');
        const line = byId('generatedLine');
        const dot = byId('generatedDot');
        const layer = byId('generationLayer');
        const input = byId('output');
        input.value = '[[0,"mousemove",1,2],[15,"mousemove",3,4]]';
        input.dispatchEvent(new Event('input', {bubbles:true}));
        const imported = input.value;
        const original = JSON.stringify(window.pointerRecorder.getResult());
        let emitted = 0;
        for (const type of ['mousemove','pointerdown','mousedown','pointerup','mouseup','click']) {
            byId('board').addEventListener(type, () => emitted++);
        }
        const measure = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        const position = () => ({ x:+dot.getAttribute('cx'), y:+dot.getAttribute('cy') });
        const remaining = () => +line.getAttribute('stroke-dashoffset');
        const generateExample = sample => {
            const random = Math.random;
            try { Math.random = () => sample; generate.click(); }
            finally { Math.random = random; }
        };

        duration.value = '0';
        generate.click();
        check(layer.hidden && statusText().includes('时长'), '无效时长启动了动画');
        duration.value = '8';
        generate.click();
        check(layer.hidden && statusText().includes('1 至 7'), '超过 7 秒的时长被接受了');
        duration.value = '';
        generateExample(0);
        check(!layer.hidden && statusText().includes('/ 1 秒'), '留空时未随机选择时长');
        generate.click();
        generateExample(.999);
        check(!layer.hidden && statusText().includes('/ 7 秒'), '随机时长上限不正确');
        generate.click();

        const lead = byId('generatedLead');
        const first = byId('generatedClickFirst');
        const second = byId('generatedClickSecond');
        const visible = marker => marker.getAttribute('visibility') === 'visible';
        duration.value = '1';
        distance.value = 'near';
        const started = performance.now();
        generateExample(0);
        const total = line.getTotalLength();
        const a = lead.getPointAtLength(0);
        const b = line.getPointAtLength(total);
        check(!layer.hidden && remaining() >= total - .01 && measure(a, position()) < .05,
            '动画未从起点或空白路线开始');
        const loop = line.getAttribute('d');
        const loopBounds = line.getBBox();
        const drawing = layer.querySelector('svg').viewBox.baseVal;
        check(!loop.includes(' A ') && loop.includes(' L ') && total > measure(a, b) * 3,
            '绕行仍是标准圆弧，或缺少明显转角');
        check(loopBounds.width >= drawing.width*.22 && loopBounds.height >= drawing.height*.42,
            '近距离绕行的横向或纵向幅度不足');
        check(!visible(first) && !visible(second), '点击标记提前出现');
        await waitFor(() => dot.classList.contains('pressed'));
        check(!visible(second) && remaining() >= total - .01, '第一段没有先停下示意按压');
        await waitFor(() => visible(first));
        check(!visible(second), '第一次点击后未继续移动');
        await waitFor(() => remaining() < total * .8);
        check(remaining() > 0 && measure(a, position()) > 1, '未逐步绘制中间状态');
        await waitFor(() => statusText().startsWith('生成与保存完成')
            || statusText().startsWith('生成完成，但保存失败'));
        check(statusText().startsWith('生成与保存完成'), statusText()+' · '+
            JSON.stringify(window.pointerRecorder.getGeneratedState()));
        check(performance.now() - started >= 995, '动画早于所设时长结束');
        check(remaining() === 0 && measure(b, position()) < .05, '光标未准确到达终点');
        check(visible(first) && visible(second), '没有显示两次点击');
        const generatedResult = window.pointerRecorder.getGeneratedResult();
        check(generatedResult.first.completedClicks === 1
            && generatedResult.full.completedClicks === 2
            && generatedResult.full.timeline.length > generatedResult.first.timeline.length,
        '生成轨迹没有形成 first/full');
        check(byId('generatedSaveStatus').textContent.includes('mouseclick-first-generate.json')
            && byId('generatedSaveStatus').textContent.includes('mouseclick-full-generate.json'),
        '生成轨迹保存结果没有显示两个文件');
        check(input.value === imported && emitted === 0
            && original === JSON.stringify(window.pointerRecorder.getResult()),
            '生成修改了回放文本、录制数据或派发了输入事件');
        check(!byId('replay').disabled, '生成清掉了已导入的回放');

        // Use the drawing clock to inspect motion and pauses without waiting in real time.
        const nativeFrame = window.requestAnimationFrame;
        let pendingFrame;
        try {
            window.requestAnimationFrame = callback => { pendingFrame = callback; return 1; };
            duration.value = '2';
            const inspectPace = async sample => {
                const epoch = performance.now();
                generateExample(sample);
                const pathLength = line.getTotalLength();
                const drawAt = progress => {
                    const frame = pendingFrame;
                    pendingFrame = null;
                    check(typeof frame === 'function', '没有排队的绘制帧');
                    frame(epoch + progress * 2000);
                    return 1 - remaining() / pathLength;
                };
                let previous = drawAt(.36);
                const strides = [];
                for (let i = 1; i <= 200; i++) {
                    const next = drawAt(.36 + .52 * i / 200);
                    check(next >= previous && next <= 1, '变速时画板进度越界或倒退');
                    strides.push(next - previous);
                    previous = next;
                }
                const peaks = strides.flatMap((step, i) => step > .003 &&
                    step > strides[i - 1] && step >= strides[i + 1] ? [i] : []);
                const paused = strides.some((step, i) => i > 10 && i < 190 &&
                    step === 0 && strides[i + 1] === 0 && strides[i + 2] === 0);
                drawAt(.99);
                check(!visible(second), '变速提前完成了第二次点击动画');
                check(drawAt(1.02) === 1 && visible(second), '变速后没有按时画完并落到终点');
                await waitFor(() => !generate.disabled);
                return {peaks, paused};
            };
            const relaxed = await inspectPace(0);
            const brisk = await inspectPace(.99);
            check(relaxed.peaks.length >= 2 && brisk.peaks.length > relaxed.peaks.length
                && relaxed.peaks[0] !== brisk.peaks[0], '快慢变化次数或位置没有改变');
            check(relaxed.paused && !brisk.paused, '短暂停顿没有做到可有可无');
        } finally {
            window.requestAnimationFrame = nativeFrame;
            duration.value = '1';
        }

        distance.value = 'far';
        generateExample(.5);
        const farLength = line.getTotalLength();
        const farStart = lead.getPointAtLength(0);
        const farDeparture = line.getPointAtLength(0);
        const farEnd = line.getPointAtLength(farLength);
        const early = line.getPointAtLength(2);
        check(measure(farStart, farEnd) > measure(a, b) * 4, '近、远端点距离未区分');
        check((early.x-farDeparture.x)*(farEnd.x-farDeparture.x)
            +(early.y-farDeparture.y)*(farEnd.y-farDeparture.y) < 0, '折返路线未先背离终点');
        generate.click();
        check(layer.hidden && statusText().includes('已停止'), '停止后仍显示生成图层');
        distance.value = 'near';
        generateExample(.9);
        const sweepBounds = line.getBBox();
        check(line.getAttribute('d').includes(' L ')
            && sweepBounds.width >= drawing.width*.47 && sweepBounds.height >= drawing.height*.4,
            '扫掠路线仍过于平滑或幅度不足');
        check(sweepBounds.x >= 0 && sweepBounds.y >= 0
            && sweepBounds.x+sweepBounds.width <= drawing.width
            && sweepBounds.y+sweepBounds.height <= drawing.height, '扫掠出了画板');
        generate.click();
        generate.click();
        byId('replay').click();
        await waitFor(() => statusText().startsWith('回放完成'));
        check(layer.hidden, '切换回放没有清除生成图层');
        generate.click();
        byId('start').click();
        check(layer.hidden && statusText().startsWith('等待空格键'), '切换采集没有恢复原启动流程');
        check(emitted === 0 && original === JSON.stringify(window.pointerRecorder.getResult()),
            '切换模式后生成数据混入了录制');
        return true;
    })()`);
    if (result !== true) throw new Error('画板生成测试未完成');
}

function createWindow() {
    const smokeTest = process.argv.includes('--smoke-test');
    const eventSmokeTest = process.argv.includes('--event-smoke-test');
    const replaySmokeTest = process.argv.includes('--replay-smoke-test');
    const generationSmokeTest = process.argv.includes('--generation-smoke-test');
    const workerOptions = generatedReturnWorker ? parseGeneratedWorkerOptions() : null;
    const headlessTest = smokeTest || eventSmokeTest || replaySmokeTest
        || generationSmokeTest || generatedReturnWorker;
    const window = new BrowserWindow({
        width:workerOptions?.windowWidth ?? 1100,
        height:workerOptions?.windowHeight ?? 850,
        show:!headlessTest,
        title:'Pointer/Mouse 事件采集',
        webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:false,
            backgroundThrottling:false, preload:__filename,
            partition:generatedReturnWorker ? `mousemove-new-return-${process.pid}`
                : headlessTest ? 'mousemove-new-smoke-test' : undefined },
    });
    storageByWindow.set(window.webContents, createOutputStorage(outputDirectory, {
        async pickRecordingDirectory(defaultPath) {
            const { canceled, filePaths } = await dialog.showOpenDialog(window, {
                title:'选择采集保存目录', defaultPath, properties:['openDirectory','createDirectory'],
            });
            return canceled ? null : filePaths[0];
        },
        async pickGeneratedDirectory(defaultPath) {
            const { canceled, filePaths } = await dialog.showOpenDialog(window, {
                title:'选择生成保存目录', defaultPath, properties:['openDirectory','createDirectory'],
            });
            return canceled ? null : filePaths[0];
        },
    }));
    window.webContents.setWindowOpenHandler(() => ({ action:'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    if (generatedReturnWorker) {
        const waitMs = (workerOptions.duration ?? 7) * 1000 + 8000;
        generatedWorkerWatchdog = setTimeout(() => {
            failGeneratedWorker(new Error('隐藏生成窗口等待结果超时'));
        }, waitMs);
        window.webContents.once('did-finish-load', async () => {
            try {
                const config = JSON.stringify({
                    duration:workerOptions.duration,
                    distance:workerOptions.distance,
                });
                await window.webContents.executeJavaScript(`(async () => {
                    const config = ${config};
                    const generate = document.querySelector('#generate');
                    const deadline = performance.now() + 5000;
                    while (generate.disabled) {
                        if (performance.now() > deadline) throw new Error('等待生成按钮可用超时');
                        await new Promise(resolve => setTimeout(resolve, 10));
                    }
                    document.querySelector('#generateDistance').value = config.distance;
                    document.querySelector('#generateDuration').value =
                        config.duration === null ? '' : String(config.duration);
                    generate.click();
                    return true;
                })()`);
            } catch (error) {
                clearTimeout(generatedWorkerWatchdog);
                failGeneratedWorker(error);
            }
        });
    }
    if (smokeTest) {
        const watchdog = setTimeout(() => app.exit(1), 10000);
        window.webContents.once('did-finish-load', async () => {
            try {
                const ready = await window.webContents.executeJavaScript(
                    `Boolean(window.pointerRecorder&&document.querySelector('#board'))`);
                if (!ready) throw new Error('新采集器未初始化');
                console.log('mousemove-new-ready');
                clearTimeout(watchdog); app.quit();
            } catch (error) {
                console.error(error); clearTimeout(watchdog); app.exit(1);
            }
        });
    }
    if (eventSmokeTest) {
        const watchdog = setTimeout(() => {
            console.error('mousemove-new event smoke test timed out');
            app.exit(1);
        }, 10000);
        window.webContents.once('did-finish-load', async () => {
            try {
                const loadedDirectory = await window.webContents.executeJavaScript(`(async () => {
                    const directory = await window.pointerRecorder.getRecordingDirectory();
                    const button = document.querySelector('#chooseRecordingDirectory');
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    if (!button || button.disabled ||
                        !document.querySelector('#recordingLocation').textContent.includes(directory)) {
                        throw new Error('采集目录按钮或默认路径没有显示');
                    }
                    return directory;
                })()`);
                if (loadedDirectory !== outputDirectory) throw new Error('默认采集目录未传入界面');
                await window.webContents.executeJavaScript(
                    `document.querySelector('#start').click()`);
                const rect = await window.webContents.executeJavaScript(`(() => {
                    const r=document.querySelector('#board').getBoundingClientRect();
                    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};
                })()`);
                window.webContents.focus();
                const waitingStatus = await window.webContents.executeJavaScript(
                    `document.querySelector('#status').textContent`);
                if (waitingStatus !== '等待空格键：按下空格后开始采集') {
                    throw new Error(`点击开始后的状态错误：${waitingStatus}`);
                }
                window.webContents.sendInputEvent({ type:'mouseMove', x:rect.x, y:rect.y });
                window.webContents.sendInputEvent({ type:'mouseDown', x:rect.x, y:rect.y,
                    button:'left', clickCount:1 });
                window.webContents.sendInputEvent({ type:'mouseUp', x:rect.x, y:rect.y,
                    button:'left', clickCount:1 });
                await sleep(20);
                const beforeSpace = await window.webContents.executeJavaScript(
                    `window.pointerRecorder.getResult()`);
                if (beforeSpace.full.timeline.length !== 0) {
                    throw new Error('按空格前不应记录鼠标事件');
                }
                window.webContents.sendInputEvent({ type:'keyDown', keyCode:'Space' });
                window.webContents.sendInputEvent({ type:'keyUp', keyCode:'Space' });
                await sleep(20);
                for (const x of [rect.x, rect.x + 10]) {
                    window.webContents.sendInputEvent({ type:'mouseMove', x, y:rect.y });
                    window.webContents.sendInputEvent({ type:'mouseDown', x, y:rect.y,
                        button:'left', clickCount:1 });
                    await sleep(30);
                    window.webContents.sendInputEvent({ type:'mouseUp', x, y:rect.y,
                        button:'left', clickCount:1 });
                    await sleep(80);
                }
                const deadline = Date.now() + 3000;
                let state;
                do {
                    state = await window.webContents.executeJavaScript(`({
                        status:document.querySelector('#status').textContent,
                        result:window.pointerRecorder.getResult()
                    })`);
                    if (state.result.full.completedClicks === 2
                        && state.status.startsWith('保存完成')) break;
                    if (state.status.startsWith('采集终止') || Date.now() > deadline) {
                        throw new Error(state.status);
                    }
                    await sleep(25);
                } while (true);
                validatePointerAwareResult(state.result);
                console.log('mousemove-new-event-ready');
                clearTimeout(watchdog); app.quit();
            } catch (error) {
                console.error(error); clearTimeout(watchdog); app.exit(1);
            }
        });
    }
    if (replaySmokeTest) {
        const watchdog = setTimeout(() => {
            console.error('mousemove-new replay smoke test timed out');
            app.exit(1);
        }, 10000);
        window.webContents.once('did-finish-load', async () => {
            try {
                const resizeTo = async (width, height) => {
                    window.setContentSize(width, height);
                    const [targetWidth, targetHeight] = window.getContentSize();
                    const deadline = Date.now() + 1500;
                    while (Date.now() <= deadline) {
                        const size = await window.webContents.executeJavaScript('[innerWidth, innerHeight]');
                        if (size[0] === targetWidth && size[1] === targetHeight) {
                            await window.webContents.executeJavaScript(
                                'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
                            return;
                        }
                        await sleep(20);
                    }
                    throw new Error('等待 Electron 内容区调整尺寸超时');
                };
                const readBoard = () => window.webContents.executeJavaScript(`(() => {
                    const rect = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
                    const board = document.querySelector('#board');
                    return { board:rect('#board'), canvas:rect('#replayCanvas'), mark:rect('.click-mark'),
                        cursor:rect('#replayCursor'), svg:rect('#generationLayer svg'),
                        viewBox:document.querySelector('#generationLayer svg').getAttribute('viewBox'),
                        drawableWidth:board.clientWidth, drawableHeight:board.clientHeight };
                })()`);
                const generateSample = () => window.webContents.executeJavaScript(`(() => {
                    const generate = document.querySelector('#generate');
                    if (generate.textContent === '停止生成') generate.click();
                    document.querySelector('#generateDuration').value = '7';
                    document.querySelector('#generateDistance').value = 'near';
                    const random = Math.random;
                    try { Math.random = () => .5; generate.click(); }
                    finally { Math.random = random; }
                    const svg = document.querySelector('#generationLayer svg');
                    const {width,height} = svg.viewBox.baseVal;
                    const path = document.querySelector('#generatedLine');
                    const rect = path.getBBox();
                    const bounds = {x:rect.x,y:rect.y,width:rect.width,height:rect.height};
                    return {width,height,bounds, geometry:path.getAttribute('d'),
                        start:document.querySelector('#generatedStart').getAttribute('transform'),
                        end:document.querySelector('#generatedEnd').getAttribute('transform')};
                })()`);
                await resizeTo(760, 620);
                const pastedTrace = JSON.stringify([
                    [0, 'mousemove', 100, 200],
                    [20, 'mousemove', 140, 230],
                    [35, 'mousedown', 140, 230],
                    [45, 'mouseup', 140, 230],
                    [45, 'click', 140, 230],
                ]);
                await window.webContents.executeJavaScript(`(() => {
                    const output=document.querySelector('#output');
                    output.value=${JSON.stringify(pastedTrace)};
                    output.dispatchEvent(new Event('input',{bubbles:true}));
                    document.querySelector('#replay').click();
                })()`);
                const waitForStatus = async prefix => {
                    const deadline = Date.now() + 3000;
                    while (Date.now() <= deadline) {
                        const state = await window.webContents.executeJavaScript(`({
                            status:document.querySelector('#status').textContent,
                            info:document.querySelector('#replayInfo').textContent,
                            marks:document.querySelectorAll('.click-mark').length,
                            recorder:window.pointerRecorder.getState(),
                            timeline:window.pointerRecorder.getResult().full.timeline.length
                        })`);
                        if (state.status.startsWith(prefix)) return state;
                        if (state.status.includes('失败') || state.status.includes('无效')) {
                            throw new Error(state.status);
                        }
                        await sleep(20);
                    }
                    throw new Error(`等待回放状态超时：${prefix}`);
                };
                const pasted = await waitForStatus('回放完成');
                if (pasted.marks !== 1 || pasted.recorder.status !== 'idle'
                    || pasted.timeline !== 0) throw new Error('粘贴文本回放影响了录制状态');

                const small = await readBoard();
                await resizeTo(1260, 920);
                const large = await readBoard();
                if (large.board.width <= small.board.width || large.board.height <= small.board.height) {
                    throw new Error('放大窗口后，画板没有同时变宽、变高');
                }
                if (large.board.width <= 1050 || large.board.height <= 430) {
                    throw new Error('画板仍受原固定尺寸限制');
                }
                const scaledBy = large.canvas.width / small.canvas.width;
                const approx = (a, b) => Math.abs(a-b) < 1;
                if (scaledBy <= 1 || !approx(large.canvas.height, small.canvas.height*scaledBy)
                    || !approx(large.mark.x+large.mark.width/2-large.canvas.x,
                        (small.mark.x+small.mark.width/2-small.canvas.x)*scaledBy)
                    || !approx(large.mark.y+large.mark.height/2-large.canvas.y,
                        (small.mark.y+small.mark.height/2-small.canvas.y)*scaledBy)
                    || !approx(large.mark.x+large.mark.width/2, large.cursor.x+large.cursor.width/2)
                    || !approx(large.mark.y+large.mark.height/2, large.cursor.y+large.cursor.height/2)) {
                    throw new Error('放大时回放画面、光标和点击标记没有等比对齐');
                }

                const fileTrace = JSON.stringify({ mouseEvents:[
                    [0, 'mousemove', 10, 20],
                    [10, 'mousedown', 20, 30],
                    [20, 'mouseup', 20, 30],
                    [20, 'click', 20, 30],
                ] });
                await window.webContents.executeJavaScript(`(() => {
                    const file=new File([${JSON.stringify(fileTrace)}],'opened-trace.json',
                        {type:'application/json'});
                    const transfer=new DataTransfer();
                    transfer.items.add(file);
                    const input=document.querySelector('#fileInput');
                    input.files=transfer.files;
                    input.dispatchEvent(new Event('change',{bubbles:true}));
                })()`);
                const loaded = await waitForStatus('轨迹已载入');
                if (!loaded.info.includes('opened-trace.json')) throw new Error('文件名未显示');
                await window.webContents.executeJavaScript(
                    `document.querySelector('#replay').click()`);
                const opened = await waitForStatus('回放完成');
                if (opened.marks !== 1 || opened.recorder.status !== 'idle'
                    || opened.timeline !== 0) throw new Error('文件回放影响了录制状态');
                const generatedFull = await generateSample();
                const generatedLarge = await readBoard();
                const checkDrawingBounds = (route, layout) => {
                    if (route.width !== layout.drawableWidth || route.height !== layout.drawableHeight) {
                        throw new Error('新生成的路线仍没有使用当前画板的实际宽高');
                    }
                    const {x,y,width,height} = route.bounds;
                    if (!(x >= 0 && y >= 0 && x+width <= route.width && y+height <= route.height)) {
                        throw new Error('新生成的绕行超出当前画板');
                    }
                };
                checkDrawingBounds(generatedFull, generatedLarge);
                await resizeTo(760, 620);
                const generatedSmall = await readBoard();
                if (generatedSmall.svg.width >= generatedLarge.svg.width
                    || generatedSmall.svg.height >= generatedLarge.svg.height
                    || !approx(generatedSmall.svg.width, generatedSmall.board.width-2)
                    || !approx(generatedSmall.svg.height, generatedSmall.board.height-2)
                    || generatedSmall.viewBox !== generatedLarge.viewBox) {
                    throw new Error('缩小窗口时动画层没有适配画板，或重算了当前路线');
                }
                const compactRoute = await generateSample();
                checkDrawingBounds(compactRoute, generatedSmall);
                await resizeTo(1260, 620);
                const widerRoute = await generateSample();
                checkDrawingBounds(widerRoute, await readBoard());
                if (widerRoute.height !== compactRoute.height
                    || widerRoute.start === compactRoute.start || widerRoute.end === compactRoute.end
                    || widerRoute.bounds.width <= compactRoute.bounds.width*1.3
                    || widerRoute.geometry === compactRoute.geometry) {
                    throw new Error('仅拉宽窗口时，起点、终点或横向绕行没有按新尺寸生成');
                }
                await resizeTo(760, 920);
                const tallerRoute = await generateSample();
                checkDrawingBounds(tallerRoute, await readBoard());
                if (tallerRoute.bounds.height <= compactRoute.bounds.height*1.3) {
                    throw new Error('仅拉高窗口时，纵向绕行没有使用新增空间');
                }
                console.log('mousemove-new-replay-ready');
                clearTimeout(watchdog); app.quit();
            } catch (error) {
                console.error(error); clearTimeout(watchdog); app.exit(1);
            }
        });
    }
    if (generationSmokeTest) {
        const watchdog = setTimeout(() => app.exit(1), 8000);
        window.webContents.once('did-finish-load', async () => {
            try {
                await verifyGeneratedVisuals(window.webContents);
                console.log('mousemove-new-generation-ready');
                app.quit();
            } catch (error) { console.error(error); app.exit(1); }
            finally { clearTimeout(watchdog); }
        });
    }
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

if (isNodeLauncher && require.main === module) {
    const child = spawn(electron, [__filename, ...process.argv.slice(2)], { stdio:'inherit' });
    child.once('error', error => { console.error(error); process.exitCode = 1; });
    child.once('exit', code => { process.exitCode = code ?? 1; });
} else if (!isNodeLauncher && process.type === 'renderer') {
    const recorder = createPointerAwareRecording();
    let generatedNow = 0;
    const generatedRecorder = createPointerAwareRecording({ now:() => generatedNow });
    contextBridge.exposeInMainWorld('pointerRecorder', {
        start:() => recorder.start(),
        record:(type, event) => recorder.record(type, event),
        getState:() => recorder.getState(),
        getResult:() => recorder.getResult(),
        startGenerated:() => {
            generatedRecorder.cancel('restarted');
            generatedNow = 0;
            return generatedRecorder.start();
        },
        cancelGenerated:reason => generatedRecorder.cancel(reason),
        recordGenerated:(type, event, offset) => {
            generatedNow = offset;
            return generatedRecorder.record(type, event);
        },
        getGeneratedState:() => generatedRecorder.getState(),
        getGeneratedResult:() => generatedRecorder.getResult(),
        normalizeReplay:input => normalizeReplayData(input),
        getRecordingDirectory:() => ipcRenderer.invoke('get-recording-directory'),
        chooseRecordingDirectory:() => ipcRenderer.invoke('choose-recording-directory'),
        getGeneratedDirectory:() => ipcRenderer.invoke('get-generated-directory'),
        chooseGeneratedDirectory:() => ipcRenderer.invoke('choose-generated-directory'),
        saveGenerated:result => ipcRenderer.invoke('save-generated-recording', result),
        save:result => ipcRenderer.invoke('save-pointer-aware-recording', result),
    });
} else if (!isNodeLauncher) {
    const activeWrites = new WeakSet();
    const saveWithWindowLock = async (event, save) => {
        const storage = getWindowStorage(event);
        if (activeWrites.has(event.sender)) throw new Error('正在保存上一份结果');
        activeWrites.add(event.sender);
        try { return await save(storage); }
        finally { activeWrites.delete(event.sender); }
    };
    ipcMain.handle('get-recording-directory',
        event => getWindowStorage(event).getRecordingDirectory());
    ipcMain.handle('choose-recording-directory',
        event => getWindowStorage(event).chooseRecordingDirectory());
    ipcMain.handle('get-generated-directory',
        event => getWindowStorage(event).getGeneratedDirectory());
    ipcMain.handle('choose-generated-directory',
        event => getWindowStorage(event).chooseGeneratedDirectory());
    ipcMain.handle('save-pointer-aware-recording',
        (event, result) => saveWithWindowLock(event,
            storage => storage.saveRecording(result)));
    ipcMain.handle('save-generated-recording',
        (event, result) => {
            if (generatedReturnWorker) {
                getWindowStorage(event);
                validatePointerAwareResult(result);
                if (generatedWorkerResultSent) throw new Error('隐藏生成结果已经返回');
                generatedWorkerResultSent = true;
                clearTimeout(generatedWorkerWatchdog);
                writeGeneratedWorkerMessage(GENERATED_RESULT_PREFIX, result, () => app.quit());
                return { firstPath:'[returned]', fullPath:'[returned]' };
            }
            return saveWithWindowLock(event, storage => storage.saveGenerated(result));
        });
    app.whenReady().then(createWindow);
    app.on('window-all-closed', () => app.quit());
}

module.exports = {
    FIRST_MOVE_LIMIT,
    generateTrace,
    createPointerAwareRecording,
    validatePointerAwareResult,
    savePointerAwareRecording,
    saveGeneratedRecording,
    normalizeReplayData,
    createOutputStorage,
};
