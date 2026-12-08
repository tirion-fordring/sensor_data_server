// 使用v8
const {getHeapStatistics} = require('node:v8');

// 使用NodeBlob
const {Blob: NodeBlob, resolveObjectURL} = require('node:buffer');

// 使用jsdom
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const jsDIR = '/Users/mitty/workplace/PyCharmMiscProject/sensor_data_server/config/js';
const sensorBridgePath = path.join(jsDIR, 'sensor_bridge.cjs');
const sensorBridge = require(sensorBridgePath).getBridge();

const sensorCoreDir = path.join(jsDIR, 'core');
const readCoreFile = file => fs.readFileSync(path.join(sensorCoreDir, file), 'utf8');

// 环境文件
const sensorEnvDir = path.join(jsDIR, 'env');
const readEnvFile = file => fs.readFileSync(path.join(sensorEnvDir, file), 'utf8');

// 读取useragent相关
const userAgentObject = JSON.parse(readEnvFile("user_agent.json"));

// 在业务脚本捕获 Math 前安装；iframe 在 jsdom 创建窗口时同步继承。
const {
    installMathCompatibility,
    installJSDOMMathCompatibility
} = require(path.join(sensorCoreDir, 'math-compatibility.js'));
installMathCompatibility(globalThis);

// 读取鼠标轨迹
// const mouseTrace = JSON.parse(fs.readFileSync(
//     path.join(__dirname, '../data/mousemove.json'),
//     'utf8'
// ));

const html = 占位符source

const {window: domWindow} = new JSDOM(html, {
    runScripts: 'outside-only',
    url: '占位符href',
    cookieJar: sensorBridge.cookieJar,
    beforeParse: installJSDOMMathCompatibility,
});
// 保持 CSS 属性位置与逻辑尺寸赋值校验；几何计算在下方独立接入 Yoga。
const {installCSSStyleDeclarationCompatibility} = require(path.join(sensorCoreDir, 'css-style-declaration-compat.js'));
installCSSStyleDeclarationCompatibility(domWindow);
const {installSystemColors} = require(path.join(sensorCoreDir, 'css-system-colors.js'));
installSystemColors(domWindow, require(path.join(sensorCoreDir, 'themes/reference-browser-colors.json')));
globalThis.Node = domWindow.Node;
// 与元素 style、getComputedStyle 共用 jsdom 的 CSSOM 构造器。
globalThis.CSSStyleDeclaration = domWindow.CSSStyleDeclaration;
const domDocument = domWindow.document;
sensorBridge.attachWindow(domWindow);
const {installYogaLayout} = require(path.join(sensorCoreDir, 'yoga-layout-adapter.js'));
installYogaLayout(domWindow, {
    getViewport: () => ({
        width: typeof innerWidth === 'number' ? innerWidth : domWindow.innerWidth,
        height: typeof innerHeight === 'number' ? innerHeight : domWindow.innerHeight,
    }),
});
for (const file of ['jquery.js', 'jquery.easy-autocomplete.min.js']) {
    domWindow.eval(readCoreFile(file));
}

domWindow.jQuery('#search_box').easyAutocomplete({
    url: '/assets/event.json',
    getValue: 'title_th',
});

// 这部分代码是解决初始化input的
const [phoneScript, translateLoader, translateMain] = [
    'intlTelInput.min.js',
    'google-translate-element.js',
    'google-translate-main.js',
].map(readCoreFile);

let ffsRuns = 0;

function mountLateFormWidgets() {
    domWindow.eval(phoneScript);
    domWindow.intlTelInput(domDocument.querySelector('#phone'), {
        initialCountry: 'th',
        separateDialCode: true,
    });

    domWindow.performance.getEntriesByType ??= () => [];
    domWindow.eval(translateLoader);
    domWindow.eval(translateMain);

    const TranslateElement = domWindow.google.translate.TranslateElement;
    new TranslateElement({
        pageLanguage: 'en',
        includedLanguages: 'ja,ko,lo,ms,vi,zh-CN,zh-TW',
        layout: TranslateElement.InlineLayout.SIMPLE,
        multilanguagePage: true,
        remoteApiProxyHandlers: {
            proxyIsSupported: () => false,
            proxySend: () => Promise.resolve(null),
            proxyCancel() {
            },
        },
    }, 'google_translate_element');
}

// 鼠标事件
const {performance: replayClock} = require('node:perf_hooks');
const {setTimeout: wait} = require('node:timers/promises');
const {playReplayTimeline} = require(path.join(jsDIR, 'replay-timeline.cjs'));
const REPLAY_TYPES = new Set([
    'mousemove',
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'click',
]);

function loadReplayTimeline(fileName) {
    const capture = JSON.parse(fs.readFileSync(
        path.join(jsDIR, '..', 'mouse_event', fileName),
        'utf8'
    ));
    if (!capture || !Array.isArray(capture.timeline)) {
        throw new TypeError(`${fileName} 缺少 timeline`);
    }
    return capture.timeline.map((event, index) => {
        if (
            !event
            || !Number.isFinite(event.offset)
            || !REPLAY_TYPES.has(event.type)
            || !Number.isFinite(event.pageX)
            || !Number.isFinite(event.pageY)
        ) {
            throw new TypeError(`${fileName} 的 timeline[${index}] 无效`);
        }
        // 防止后续代码修改原始解析结果。
        return {...event};
    });
}

function loadReplayTimelineFromCode(trace) {
    if (!trace || !Array.isArray(trace.timeline)) {
        throw new TypeError(`json缺少 timeline`);
    }
    return trace.timeline.map((event, index) => {
        if (
            !event
            || !Number.isFinite(event.offset)
            || !REPLAY_TYPES.has(event.type)
            || !Number.isFinite(event.pageX)
            || !Number.isFinite(event.pageY)
        ) {
            throw new TypeError(`json 的 timeline[${index}] 无效`);
        }
        // 防止后续代码修改原始解析结果。
        return {...event};
    });
}

// 生成轨迹失败再读取轨迹
let first, full;

let g_first = first鼠标轨迹;
let g_full = full鼠标轨迹;

if (g_first === null || g_full === null) {
    first = loadReplayTimeline('mouseclick-first-new.json');
    full = loadReplayTimeline('mouseclick-full-new.json');
} else {
    first = loadReplayTimelineFromCode(g_first)
    full = loadReplayTimelineFromCode(g_full)
}
if (
    JSON.stringify(first)
    !== JSON.stringify(full.slice(0, first.length))
) {
    throw new Error('第二份 timeline 的前缀与第一份不一致');
}
// 第一段完成后只继续回放剩余部分。
const second = full.slice(first.length);

let fireMousemove;
let firePointerdown;
let fireMousedown;
let firePointerup;
let fireMouseup;
let fireClick;

let origin;
let firstTask;
let secondTask;
let replayTask;

function dispatchInput(event) {
    const callback = {
        mousemove: fireMousemove,
        pointerdown: firePointerdown,
        mousedown: fireMousedown,
        pointerup: firePointerup,
        mouseup: fireMouseup,
        click: fireClick,
    }[event.type];

    if (typeof callback !== 'function') {
        throw new Error(`${event.type} 的回放入口尚未接好`);
    }

    sensorBridge.markMouseEvent(event.type);
    return callback(event);
}

async function play(rows) {
    return playReplayTimeline(rows, {
        origin,
        now: () => replayClock.now(),
        wait,
        dispatch: dispatchInput,
    });
}

function startFirst() {
    // 延迟到微任务执行，保证回调触发 send 前 firstTask 已赋值。
    return firstTask ??= Promise.resolve().then(() => {
        origin = replayClock.now();
        return play(first);
    });
}

function startSecond() {
    if (!firstTask) throw new Error('第一段尚未启动');
    return secondTask ??= firstTask.then(() => play(second));
}

function startReplay() {
    // Request count is not an event phase: click/response callbacks may also send.
    return replayTask ??= startFirst()
        .then(() => startSecond())
        .then(() => sensorBridge.finish());
}

function replayError(error) {
    if (error && /^BRIDGE_[A-Z_]+$/.test(error.code || '')) throw error;
    sensorBridge.fail('BRIDGE_REPLAY_FAILED');
}

// 清除 node 环境特征
!function () {
    delete global[Symbol.toStringTag];
    __filename = undefined;
    __dirname = undefined;
    delete __filename;
    delete jsdom;
    delete __dirname;
    delete global;
    delete setImmediate;
    delete clearImmediate;
    // delete process;
    delete Buffer;
    exports = undefined;
    module = undefined;
    require = undefined;
    delete exports;
    delete module;
    delete require;
}();

// 工具，hook
!function () {
    let watch_settings = {
        exclude_array: ["Math", "String", "Symbol", "Array", "Reflect", "Object", "Function", "Promise", "JSON", "Date", "parseInt", "globalThis", "isNaN", "Uint8Array", "encodeURI", 'window', 'RegExp', 'encodeURIComponent', 'parseFloat']
    }
    watch = function (obj, name) {
        return new Proxy(obj, {
            get(target, p, receiver) {
                let val = p === "contentWindow"
                    ? Reflect.get(target, p, receiver)
                    : target[p];
                if (watch_settings.exclude_array.includes(p)) {
                } else if (typeof val === 'function') {
                    console.log('取值:', name, '.', p, ' => function');
                } else {
                    console.log('取值:', name, '.', p, ' =>', val);
                }
                return val;
            },
            set(target, p, value, receiver) {
                let val = target[p];
                if (typeof val === 'function' && typeof value === 'function') {
                    console.log('设置值:', name, '.', p, '= function <== function');
                } else if (typeof val === 'function') {
                    console.log('设置值:', name, '.', p, '=', value, '<== function');
                } else if (typeof value === 'function') {
                    console.log('设置值:', name, '.', p, '= function <==', val);
                } else {
                    console.log('设置值:', name, '.', p, '=', value, '<==', val);
                }
                // return target[p] = value;
                return Reflect.set(target, p, value);
            },
            has(target, property) {
                const result = Reflect.has(target, property);

                console.log(
                    `[Proxy.has] ${String(property)} in ${name} => ${result}`,
                    {
                        expression: `${String(property)} in ${name}`,
                        property,
                        target,
                        returnValue: result
                    }
                );

                return result;
            }
        })
    }

    set_func_name = function (func, name) {
        Object.defineProperty(func, 'name', {
            configurable: true,
            value: name
        });
    }

    // 设置 toString 名称
    set_toString = function (obj, s) {
        Object.defineProperty(obj, Symbol.toStringTag, {
            value: s,
            configurable: true
        });
    }

    // 设置属性为不可枚举
    let set_native = function set_native(func, key, value) {
        Object.defineProperty(func, key, {
            "enumerable": false,
            'configurable': true,
            'writable': true,
            'value': value
        })
    }

    // function 补 toString
    let toString_ = Function.prototype.toString;
    let my_symbol = Symbol('(HD 236300)_' + Math.random());
    // 调用此方法为函数设置 myFunction_toString_symbol 属性
    set_func_native = (func) => {
        set_native(func, my_symbol, `function ${func.name || ''}() { [native code] }`);
    }
    // 重写的 toString 方法，如果 this 拥有 my_symbol 属性，则返回 native code
    let toString = function toString() {
        return typeof this == 'function' && this[my_symbol] || toString_.call(this);
    }
    delete Function.prototype.toString;
    // 重写原型上的 toString
    set_native(Function.prototype, 'toString', toString);
    // 套娃给 toString 方法设置一个 toString
    set_func_native(Function.prototype.toString);
    // 删除 toString 的原型
    Function.prototype.toString.prototype = undefined;

    let obj_to_str = Object.prototype.toString
    Object.prototype.toString = function toString() {
        let res = obj_to_str.call(this, ...arguments);
        console.log(`调用 ==> Object.prototype.toString ==> `, this, '==>', res);
        return res;
    }

    let func_to_str = Function.prototype.toString;
    Function.prototype.toString = function toString() {
        let res = func_to_str.call(this, ...arguments);
        console.log(`调用 ==> Function.prototype.toString ==> `, this, '==>', res);
        return res;
    }

    let getOwnPropertyNames_ = Object.getOwnPropertyNames;
    Object.getOwnPropertyNames = function getOwnPropertyNames(obj) {
        let res = getOwnPropertyNames_(obj);
        console.log(`调用 ==> Object.getOwnPropertyNames ==> `, obj, '==>', res);
        return res;
    }

    let keys_ = Object.keys;
    Object.keys = function keys(obj) {
        let res = keys_(obj);
        console.log(`调用 ==> Object.keys ==> `, obj, '==>', res);
        return res;
    }

    let getOwnPropertyDescriptor_ = Object.getOwnPropertyDescriptor;
    Object.getOwnPropertyDescriptor = function getOwnPropertyDescriptor(obj, attr) {
        let res;
        if (obj === navigator && attr === 'webdriver') {
            res = undefined;
        } else if (obj === navigator.__proto__ && attr === 'webdriver') {
            let get = function () {
            };
            set_func_name(get, "get webdriver");
            set_func_native(get);
            get = watch(get, "Object.getOwnPropertyDescriptor(navigator.__proto__, 'webdriver').get")
            res = watch({
                configurable: true,
                enumerable: true,
                get: get
            }, "Object.getOwnPropertyDescriptor(navigator.__proto__, 'webdriver')")
        } else {
            res = getOwnPropertyDescriptor_(obj, attr);
        }
        console.log(`调用 ==> Object.getOwnPropertyDescriptor ==> `, obj, attr, '==>', res);
        return res;
    };
    set_func_native(Object.getOwnPropertyDescriptor);

    let getOwnPropertyDescriptors_ = Object.getOwnPropertyDescriptors;
    Object.getOwnPropertyDescriptors = function getOwnPropertyDescriptors(obj) {
        let res;
        if (obj === Navigator.prototype) {
            let get_languages = function () {
            };
            set_func_name(get_languages, 'get languages');
            set_func_native(get_languages);
            let get_vendor = function () {
            };
            set_func_name(get_vendor, 'get vendor');
            set_func_native(get_vendor);
            res = watch({
                languages: {
                    get: get_languages
                },
                vendor: {
                    get: get_vendor
                }
            }, 'Object.getOwnPropertyDescriptors(Navigator.prototype)');
        } else {
            res = getOwnPropertyDescriptors_(obj);
        }
        console.log(`调用 ==> Object.getOwnPropertyDescriptors ==> `, obj, '==>', res);
        return res;
    }


}();

// FileReader  ontouchstart   outerWidth mozInnerScreenY

function appendChild(arg) {
    return arg;
}

function removeChild(node) {
    const index = this.childNodes.indexOf(node);

    if (index === -1) {
        throw Object.assign(new Error("Node is not a child"), {
            name: "NotFoundError"
        });
    }

    this.childNodes.splice(index, 1);
    node.parentNode = null;

    return node;
}

// 最终获取结果不用
console.log = function () {

}

// 保存ver，重写序列化
const jstr = JSON.stringify;
let sensorObjCount = 1;

JSON.stringify = function (obj) {
    if (obj && obj.ver && obj.ajr) {
        const packetNo = sensorObjCount++;

        // perf校准
        if (obj.perf) {
            obj.perf.s236 = "0.10";
            obj.perf.s239 = "0.10";
            obj.perf.s240 = "0.00";
        }

        let serializedObj = obj;

        /*
         * 第4包在第二次mousedown时构造，此时源码内部tcd还是1；
         * 真实浏览器最终序列化时已经包含第二次可信click。
         *
         * 克隆tcd后只修改本次序列化结果，不能直接修改obj.tcd，
         * 否则稍后的真实click还会把内部计数加到3。
         */
        if (
            packetNo === 4
            && obj.tcd
            && typeof obj.tcd === "object"
        ) {
            const tcd = Object.fromEntries(
                Object.entries(obj.tcd).map(([key, value]) => [
                    key,
                    Array.isArray(value) ? value.slice() : value,
                ])
            );

            const pendingClick = Object.entries(tcd).find(
                ([key, value]) =>
                    key.endsWith("_c")
                    && Array.isArray(value)
                    && value.length === 3
                    && value[0] === 1
                    && value[1] === 0
                    && value[2] === 0
            );

            if (pendingClick) {
                pendingClick[1][0] += 1;

                // 只替换本次序列化对象，不修改源码内部obj.tcd
                serializedObj = {
                    ...obj,
                    tcd,
                };
            }
        }

        fs.writeFile(
            `/Users/mitty/workplace/PyCharmMiscProject/sensor_data_server/compare/local/${packetNo}.json`,
            jstr(serializedObj, null, 2),
            "utf8",
            () => {
            }
        );

        // 实际请求也使用校准后的对象
        return jstr(serializedObj);
    }

    return jstr(obj);
};

outNum = 0


XMLHttpRequest = function XMLHttpRequest() {
    return watch(sensorBridge.createXHR(seq => {
        outNum = seq;
        if (seq === 1) {
            mountLateFormWidgets();
            speechSynthesis.onvoiceschanged?.();
        } else if (seq === 2) {
            startReplay().catch(replayError);
        }
    }), '(new XMLHttpRequest)');
}

// 鼠标回放
function getReplayTarget() {
    // const target = domDocument.body;
    //
    // if (!target) {
    //     throw new Error('本地测试页面缺少 body');
    // }
    const target = domDocument.querySelector(
        'main.main-container.signin-page > .container > .row > .col-12'
    );

    if (!target) {
        throw new Error('找不到浏览器实际点击目标 div.col-12');
    }

    return target;

}

function createMouseButtonReplay(type, listener) {
    return event => {
        const target = getReplayTarget();

        return listener(watch({
            type,

            pageX: event.pageX,
            pageY: event.pageY,
            clientX: event.pageX,
            clientY: event.pageY,

            target,
            toElement: target,

            button: Number.isFinite(event.button)
                ? event.button
                : 0,

            buttons: Number.isFinite(event.buttons)
                ? event.buttons
                : type === 'mousedown' ? 1 : 0,

            which: 1,

            detail: Number.isFinite(event.detail)
                ? event.detail
                : 1,

            isTrusted: event.isTrusted !== false,
        }, `window.addEventListener("${type}", function(params){debugger;})`));
    };
}

function createPointerReplay(type, listener) {
    return event => {
        const target = getReplayTarget();

        return listener(watch({
            type,

            pageX: event.pageX,
            pageY: event.pageY,
            clientX: event.pageX,
            clientY: event.pageY,

            target,
            toElement: target,

            button: Number.isFinite(event.button)
                ? event.button
                : 0,

            buttons: Number.isFinite(event.buttons)
                ? event.buttons
                : type === 'pointerdown' ? 1 : 0,

            which: 1,

            pointerId: Number.isFinite(event.pointerId)
                ? event.pointerId
                : 1,

            // 这一项很重要。缺失时源码会把事件当作非鼠标 Pointer。
            pointerType: event.pointerType || 'mouse',

            isPrimary: event.isPrimary !== false,

            pressure: Number.isFinite(event.pressure)
                ? event.pressure
                : type === 'pointerdown' ? 0.5 : 0,

            width: Number.isFinite(event.width)
                ? event.width
                : 1,

            height: Number.isFinite(event.height)
                ? event.height
                : 1,

            detail: Number.isFinite(event.detail)
                ? event.detail
                : 0,

            isTrusted: event.isTrusted !== false,
        }, `window.addEventListener("${type}", function(params){debugger;})`));
    };
}

addEventListener = function addEventListener(type, listener, a3, a4) {
    console.log(`调用 ==> window.addEventListener("${type}")`);
    switch (type) {
        case 'mousemove':
            fireMousemove = event => {
                const x = event.pageX;
                const y = event.pageY;

                return listener(watch({
                    type,

                    pageX: x,
                    pageY: y,
                    clientX: x,
                    clientY: y,

                    target: watch(
                        {},
                        `取值 ==> window.addEventListener("${type}").target`
                    ),

                    toElement: watch({
                        getAttribute(arg) {
                            switch (arg) {
                                case 'name':
                                case 'id':
                                    return null;
                                default:
                                    return null;
                            }
                        }
                    }, `取值 ==> window.addEventListener("${type}").toElement`),

                    button: Number.isFinite(event.button)
                        ? event.button
                        : 0,

                    buttons: Number.isFinite(event.buttons)
                        ? event.buttons
                        : 0,

                    isTrusted: event.isTrusted !== false,
                }, `window.addEventListener("${type}", function(params){debugger;})`));
            };
            break;

        case 'pointerdown':
            firePointerdown = createPointerReplay(type, listener);
            break;

        case 'mousedown':
            fireMousedown = createMouseButtonReplay(type, listener);
            break;

        case 'pointerup':
            firePointerup = createPointerReplay(type, listener);
            break;

        case 'mouseup':
            fireMouseup = createMouseButtonReplay(type, listener);
            break;

        case 'click':
            fireClick = createMouseButtonReplay(type, listener);
            break;
        // case 'removeEventListener':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        case 'change':
            listener(watch({
                changed: null
            }, `window.addEventListener("${type}", function(params){debugger;})`))
            break;
        case 'deviceorientation':
            setTimeout(() => {
                listener(watch({
                    alpha: null,
                    beta: null,
                    gamma: null,
                    isTrusted: true,
                }, `window.addEventListener("${type}", function(params){debugger;})`))
            }, 50)
            break;
        case 'devicemotion':
            setTimeout(() => {
                listener(watch({
                    isTrusted: true,
                    acceleration: watch({
                        x: null,
                        y: null,
                        z: null,
                    }, `window.addEventListene("${type}", function(params){debugger;}.acceleration`),
                    accelerationIncludingGravity: watch({
                        x: null,
                        y: null,
                        z: null,
                    }, `window.addEventListene("${type}", function(params){debugger;}.accelerationIncludingGravity`),
                    rotationRate: watch({
                        alpha: null,
                        beta: null,
                        gamma: null,
                    }, `window.addEventListene("${type}", function(params){debugger;}.rotationRate`),
                }, `window.addEventListener("${type}", function(params){debugger;})`))
            }, 50)
            break;
        // case 'touchmove':  // 不需要补
        //     // listener(watch({
        //     //
        //     // }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'touchstart': // 不需要补
        //     // listener(watch({
        //     //
        //     // }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'touchend': // 不需要补
        //     // listener(watch({
        //     //
        //     // }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'touchcancel': // 不需要补
        //     // listener(watch({
        //     //
        //     // }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'keydown':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'keyup':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'keypress':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'visibilitychange':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'blur':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        // case 'focus':
        //     listener(watch({
        //
        //     }, `window.addEventListener("${type}", function(params){debugger;})`))
        //     break;
        default:
            // debugger;
            break;
    }

    // debugger;
}
// btoa = function btoa(arg) {
//     debugger;
//     return btoa(arg)
// }
ServiceWorker = function ServiceWorker() {
    debugger;
}
ServiceWorkerContainer = function ServiceWorkerContainer() {
    debugger;
}
DeviceOrientationEvent = function DeviceOrientationEvent() {
    debugger;
}
DeviceMotionEvent = function DeviceMotionEvent() {
    debugger;
}
OfflineAudioContext = function OfflineAudioContext(channels, length, sampleRate) {
    const name = 'window.OfflineAudioContext';
    if (channels !== 1 || length !== 44100 || sampleRate !== 44100) {
        return watch({}, name);
    }

    const samples = new Float32Array(length);
    samples[0] = -0.119869;
    const audioParam = () => ({value: 0});

    return watch({
        destination: {},

        createOscillator() {
            return {
                frequency: audioParam(), connect() {
                }, start() {
                }
            };
        },

        createDynamicsCompressor() {
            return {
                threshold: audioParam(),
                knee: audioParam(),
                ratio: audioParam(),
                attack: audioParam(),
                release: audioParam(),
                reduction: -19.004105,
                connect() {
                },
            };
        },

        async startRendering() {
            return {
                getChannelData() {
                    return samples;
                }
            };
        },

        createAnalyser() {
            return {
                fftSize: 2048,
                get frequencyBinCount() {
                    return this.fftSize / 2;
                },
                getFloatFrequencyData(data) {
                    data.fill(-Infinity);
                },
                getFloatTimeDomainData(data) {
                    data.fill(0);
                },
            };
        },

        createBufferSource() {
            return {
                buffer: null, connect() {
                }, start() {
                }
            };
        },
    }, name);
};
TouchEvent = function TouchEvent() {
    debugger;
}
getComputedStyle = domWindow.getComputedStyle.bind(domWindow);

HTMLIFrameElement = function HTMLIFrameElement() {
    debugger;
}
SharedWorker = function SharedWorker(url) {
    if (!url.startsWith('blob:nodedata:') || resolveObjectURL(url)) {
        return;
    }

    this.port = {
        start() {
        }
    };
    setTimeout(() => this.onerror?.(new domWindow.Event('error')), 0);
};
OffscreenCanvas = function OffscreenCanvas(a1, a2) {
    return watch({
        getContext: function getContext(arg) {
            return watch({
                getExtension: function getExtension() {
                    return watch({
                        UNMASKED_VENDOR_WEBGL: 37445,
                        UNMASKED_RENDERER_WEBGL: 37446,
                    }, "window.OffscreenCanvas.getContext.getExtension")
                },
                getParameter: function getParameter(arg) {
                    switch (arg) {
                        case 37445:
                            return "Google Inc. (Apple)"
                        case 37446:
                            return "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)"
                        default:
                            debugger;
                    }
                    return "Google Inc. (Apple)"
                }
            }, "window.OffscreenCanvas.getContext")
        }
    }, "window.OffscreenCanvas")
}
BarcodeDetector = function () {
    debugger;
}

Navigator = function Navigator() {
    debugger;
}
Blob = NodeBlob;
File = function File(fileBits, fileName) {
    debugger;
};
Object.setPrototypeOf(File, Blob);
Object.setPrototypeOf(File.prototype, Blob.prototype);
set_toString(File.prototype, 'File');
set_func_native(File);
PushManager = function PushManager() {
    debugger;
}
Document = function Document() {
    debugger;
}
Object.defineProperty(Document.prototype, "hasPrivateToken", {
    value: function hasPrivateToken(issuer) {
        console.log("调用 ==> document.hasPrivateToken", issuer);
        debugger;
        throw new Error("hasPrivateToken 的调用行为尚未实现");
    },
    writable: true,
    enumerable: true,
    configurable: true
});
set_func_native(Document.prototype.hasPrivateToken);
PointerEvent = function PointerEvent() {
    debugger;
}
HTMLElement = function HTMLElement() {
    debugger;
}
RTCPeerConnection = function RTCPeerConnection() {
    debugger;
}
webkitRTCPeerConnection = function webkitRTCPeerConnection() {
    debugger;
}
XPathResult = function XPathResult() {
    debugger;
}
Notification = function Notification() {
    debugger;
}
FileReader = function FileReader() {
    debugger;
}


Storage = function Storage() {
};
set_toString(Storage.prototype, 'Storage');
Storage.prototype.getItem = function getItem(key) {
    if (this[key]) {
        return this[key];
    }
    return null;
};
set_func_native(Storage.prototype.getItem);
Storage.prototype.removeItem = function removeItem(key) {
    delete this[key];
};
set_func_native(Storage.prototype.removeItem);
Storage.prototype.setItem = function setItem(key, value) {
    this[key] = value;
};
set_func_native(Storage.prototype.setItem);
localStorage = {
    dummy: watch({}, "dummy"),
}
;localStorage.__proto__ = Storage.prototype;
sessionStorage = {};
sessionStorage.__proto__ = Storage.prototype;


frames = {
    ServiceWorkerRegistration: watch({}, "ServiceWorkerRegistration"),
}


chrome = {
    app: {
        isInstalled: false,
        InstallState: {
            DISABLED: "disabled",
            INSTALLED: "installed",
            NOT_INSTALLED: "not_installed"
        },
        RunningState: {
            CANNOT_RUN: "cannot_run",
            READY_TO_RUN: "ready_to_run",
            RUNNING: "running"
        }
    }
};


PublicKeyCredential = {}


AuthenticatorResponse = {}


AuthenticatorAttestationResponse = {}


AuthenticatorAssertionResponse = {}


MediaMetadata = {}


webkitAudioContext = {}


const audioContextDefaults = {
    baseLatency: 0.005333333333333333,
    outputLatency: 0,
    onerror: null,
    playbackStats: {},
    sinkId: "",
    onsinkchange: null,
    [Symbol.toStringTag]: "AudioContext",
    destination: {},
    sampleRate: 48000,
    currentTime: 0,
    listener: {},
    state: "running",
    onstatechange: null,
    renderQuantumSize: 128,
    audioWorklet: {}
};
AudioContext = function AudioContext() {
    Object.assign(this, audioContextDefaults);
    this.destination = {
        numberOfOutputs: 0,
        channelCountMode: 'explicit',
    };
};

AudioContext.prototype.decodeAudioData = function decodeAudioData(buffer) {
    return Promise.reject(
        new domWindow.DOMException('Unable to decode audio data', 'EncodingError')
    );
};
AudioContext.prototype.close = function close() {
    this.state = 'closed';
    return Promise.resolve();
};
AudioContext.prototype.createAnalyser = function createAnalyser() {
    return {
        minDecibels: -100,
        fftSize: 2048,
    };
};

AudioContext.prototype.createOscillator = function createOscillator() {
    return {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        channelInterpretation: 'speakers',
        connect(node) {
            return node;
        },
    };
};

AudioContext.prototype.createGain = function createGain() {
    return {
        numberOfOutputs: 1,
        connect(node) {
            return node;
        },
    };
};


crossOriginIsolated = false;


location = {
    "ancestorOrigins": {},
    "href": "https://event.thaiticketmajor.com/user/signin.php?redir=/index.html",
    "origin": "https://event.thaiticketmajor.com",
    "protocol": "https:",
    "host": "event.thaiticketmajor.com",
    "hostname": "event.thaiticketmajor.com",
    "port": "",
    "pathname": "/user/signin.php",
    "search": "?redir=/index.html",
    "hash": ""
};


history = {
    pushState: function () {
        debugger;
    },
    replaceState: function () {
        debugger;
    }
}


cookieStore = sensorBridge.cookieStore;


screen = {
    colorDepth: 24,
    pixelDepth: 24,
    availWidth: 2560,
    availHeight: 1410,
    width: 2560,
    height: 1440,
    availTop: 30,
    availLeft: 0,
    isExtended: false
}


speechSynthesis = {
    getVoices: function () {
        if (outNum === 0) {
            return [];
        }
        return [
            {
                "voiceURI": "婷婷",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Albert",
                "lang": "en-US"
            },
            {
                "voiceURI": "Alice",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Alva",
                "lang": "sv-SE"
            },
            {
                "voiceURI": "Amélie",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Amira",
                "lang": "ms-MY"
            },
            {
                "voiceURI": "Anna",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Bad News",
                "lang": "en-US"
            },
            {
                "voiceURI": "Bahh",
                "lang": "en-US"
            },
            {
                "voiceURI": "Bells",
                "lang": "en-US"
            },
            {
                "voiceURI": "Boing",
                "lang": "en-US"
            },
            {
                "voiceURI": "Bubbles",
                "lang": "en-US"
            },
            {
                "voiceURI": "Carmit",
                "lang": "he-IL"
            },
            {
                "voiceURI": "Cellos",
                "lang": "en-US"
            },
            {
                "voiceURI": "Damayanti",
                "lang": "id-ID"
            },
            {
                "voiceURI": "Daniel",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Daria",
                "lang": "bg-BG"
            },
            {
                "voiceURI": "Eddy (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Eddy (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Eddy (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Eddy (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Eddy (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Eddy (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Eddy (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Eddy (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Eddy (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Eddy (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Eddy (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Eddy (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Eddy (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Eddy (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Ellen",
                "lang": "nl-BE"
            },
            {
                "voiceURI": "Flo (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Flo (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Flo (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Flo (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Flo (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Flo (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Flo (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Flo (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Flo (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Flo (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Flo (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Flo (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Flo (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Flo (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Fred",
                "lang": "en-US"
            },
            {
                "voiceURI": "Geeta",
                "lang": "te-IN"
            },
            {
                "voiceURI": "Good News",
                "lang": "en-US"
            },
            {
                "voiceURI": "Grandma (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Grandma (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Grandma (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Grandma (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Grandma (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Grandma (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Grandma (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Grandma (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Grandma (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Grandma (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Grandma (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Grandma (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Grandma (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Grandma (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Grandpa (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Grandpa (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Grandpa (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Grandpa (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Grandpa (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Grandpa (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Grandpa (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Grandpa (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Grandpa (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Grandpa (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Grandpa (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Grandpa (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Grandpa (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Grandpa (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Ioana",
                "lang": "ro-RO"
            },
            {
                "voiceURI": "Jacques",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Jester",
                "lang": "en-US"
            },
            {
                "voiceURI": "Joana",
                "lang": "pt-PT"
            },
            {
                "voiceURI": "Junior",
                "lang": "en-US"
            },
            {
                "voiceURI": "Kanya",
                "lang": "th-TH"
            },
            {
                "voiceURI": "Karen",
                "lang": "en-AU"
            },
            {
                "voiceURI": "Kathy",
                "lang": "en-US"
            },
            {
                "voiceURI": "Kyoko",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Lana",
                "lang": "hr-HR"
            },
            {
                "voiceURI": "Laura",
                "lang": "sk-SK"
            },
            {
                "voiceURI": "Lekha",
                "lang": "hi-IN"
            },
            {
                "voiceURI": "Lesya",
                "lang": "uk-UA"
            },
            {
                "voiceURI": "Linh",
                "lang": "vi-VN"
            },
            {
                "voiceURI": "Luciana",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Majed",
                "lang": "ar-001"
            },
            {
                "voiceURI": "Melina",
                "lang": "el-GR"
            },
            {
                "voiceURI": "Milena",
                "lang": "ru-RU"
            },
            {
                "voiceURI": "Moira",
                "lang": "en-IE"
            },
            {
                "voiceURI": "Montse",
                "lang": "ca-ES"
            },
            {
                "voiceURI": "Mónica",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Nora",
                "lang": "nb-NO"
            },
            {
                "voiceURI": "Organ",
                "lang": "en-US"
            },
            {
                "voiceURI": "Paulina",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Piya",
                "lang": "bn-IN"
            },
            {
                "voiceURI": "Ralph",
                "lang": "en-US"
            },
            {
                "voiceURI": "Reed (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Reed (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Reed (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Reed (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Reed (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Reed (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Reed (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Reed (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Reed (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Reed (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Reed (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Reed (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Reed (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Rishi",
                "lang": "en-IN"
            },
            {
                "voiceURI": "Rocko (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Rocko (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Rocko (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Rocko (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Rocko (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Rocko (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Rocko (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Rocko (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Rocko (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Rocko (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Rocko (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Rocko (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Rocko (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Rocko (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Samantha",
                "lang": "en-US"
            },
            {
                "voiceURI": "Sandy (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Sandy (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Sandy (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Sandy (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Sandy (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Sandy (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Sandy (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Sandy (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Sandy (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Sandy (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Sandy (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Sandy (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Sandy (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Sandy (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Sara",
                "lang": "da-DK"
            },
            {
                "voiceURI": "Satu",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Shelley (中文（中国大陆）)",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Shelley (中文（台湾）)",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Shelley (德语（德国）)",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Shelley (英语（英国）)",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Shelley (英语（美国）)",
                "lang": "en-US"
            },
            {
                "voiceURI": "Shelley (西班牙语（西班牙）)",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Shelley (西班牙语（墨西哥）)",
                "lang": "es-MX"
            },
            {
                "voiceURI": "Shelley (芬兰语（芬兰）)",
                "lang": "fi-FI"
            },
            {
                "voiceURI": "Shelley (法语（加拿大）)",
                "lang": "fr-CA"
            },
            {
                "voiceURI": "Shelley (法语（法国）)",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Shelley (意大利语（意大利）)",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Shelley (日语（日本）)",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Shelley (韩语（韩国）)",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Shelley (葡萄牙语（巴西）)",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Soumya",
                "lang": "kn-IN"
            },
            {
                "voiceURI": "Superstar",
                "lang": "en-US"
            },
            {
                "voiceURI": "Tessa",
                "lang": "en-ZA"
            },
            {
                "voiceURI": "Thomas",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Tina",
                "lang": "sl-SI"
            },
            {
                "voiceURI": "Trinoids",
                "lang": "en-US"
            },
            {
                "voiceURI": "Tünde",
                "lang": "hu-HU"
            },
            {
                "voiceURI": "Vani",
                "lang": "ta-IN"
            },
            {
                "voiceURI": "Whisper",
                "lang": "en-US"
            },
            {
                "voiceURI": "Wobble",
                "lang": "en-US"
            },
            {
                "voiceURI": "Xander",
                "lang": "nl-NL"
            },
            {
                "voiceURI": "Yelda",
                "lang": "tr-TR"
            },
            {
                "voiceURI": "Yuna",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Zarvox",
                "lang": "en-US"
            },
            {
                "voiceURI": "Zosia",
                "lang": "pl-PL"
            },
            {
                "voiceURI": "Zuzana",
                "lang": "cs-CZ"
            },
            {
                "voiceURI": "善怡",
                "lang": "yue-HK"
            },
            {
                "voiceURI": "美嘉",
                "lang": "zh-TW"
            },
            {
                "voiceURI": "Google Deutsch",
                "lang": "de-DE"
            },
            {
                "voiceURI": "Google US English",
                "lang": "en-US"
            },
            {
                "voiceURI": "Google UK English Female",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Google UK English Male",
                "lang": "en-GB"
            },
            {
                "voiceURI": "Google español",
                "lang": "es-ES"
            },
            {
                "voiceURI": "Google español de Estados Unidos",
                "lang": "es-US"
            },
            {
                "voiceURI": "Google français",
                "lang": "fr-FR"
            },
            {
                "voiceURI": "Google हिन्दी",
                "lang": "hi-IN"
            },
            {
                "voiceURI": "Google Bahasa Indonesia",
                "lang": "id-ID"
            },
            {
                "voiceURI": "Google italiano",
                "lang": "it-IT"
            },
            {
                "voiceURI": "Google 日本語",
                "lang": "ja-JP"
            },
            {
                "voiceURI": "Google 한국의",
                "lang": "ko-KR"
            },
            {
                "voiceURI": "Google Nederlands",
                "lang": "nl-NL"
            },
            {
                "voiceURI": "Google polski",
                "lang": "pl-PL"
            },
            {
                "voiceURI": "Google português do Brasil",
                "lang": "pt-BR"
            },
            {
                "voiceURI": "Google русский",
                "lang": "ru-RU"
            },
            {
                "voiceURI": "Google 普通话（中国大陆）",
                "lang": "zh-CN"
            },
            {
                "voiceURI": "Google 粤語（香港）",
                "lang": "zh-HK"
            },
            {
                "voiceURI": "Google 國語（臺灣）",
                "lang": "zh-TW"
            }
        ]
    },
    onvoiceschanged: null
}


indexedDB = {}


navigator = {
    userAgentData: (() => {
        const profile = userAgentObject["158"];
        const lowEntropyData = profile.lowEntropy;
        const highEntropyData = profile.highEntropy;

        // 初始化时复制一次，避免修改 userAgentObject 原始配置。
        // 只冻结数组，保持同一个 FrozenArray。
        const frozenBrands = Object.freeze(
            lowEntropyData.brands.map(item => ({...item}))
        );

        const frozenFullVersionList = Object.freeze(
            highEntropyData.fullVersionList.map(item => ({...item}))
        );

        function lowEntropy() {
            return {
                brands: frozenBrands,
                mobile: lowEntropyData.mobile,
                platform: lowEntropyData.platform
            };
        }

        const highEntropyByHint = {
            architecture: highEntropyData.architecture,
            bitness: highEntropyData.bitness,
            fullVersionList: frozenFullVersionList,
            model: highEntropyData.model,
            platformVersion: highEntropyData.platformVersion,
            uaFullVersion: highEntropyData.uaFullVersion,
            wow64: highEntropyData.wow64
        };

        const data = {
            get brands() {
                return frozenBrands;
            },

            get mobile() {
                return lowEntropyData.mobile;
            },

            get platform() {
                return lowEntropyData.platform;
            },

            toJSON: function toJSON() {
                return lowEntropy();
            },

            getHighEntropyValues: function getHighEntropyValues(hints) {
                // 高熵结果始终先包含三个低熵字段。
                const result = lowEntropy();

                for (const hint of hints) {
                    if (Object.hasOwn(highEntropyByHint, hint)) {
                        result[hint] = highEntropyByHint[hint];
                    }
                }

                const ordered = {};

                for (const key of Object.keys(result).sort()) {
                    ordered[key] = result[key];
                }

                return Promise.resolve(
                    watch(
                        ordered,
                        "navigator.userAgentData.getHighEntropyValues.result"
                    )
                );
            }
        };

        set_toString(data, "NavigatorUAData");

        return watch(data, "navigator.userAgentData");
    })(),
    cookieEnabled: true,
    webdriver: false,
    onLine: true,
    product: "Gecko",
    productSub: "20030107",
    mimeTypes: watch({}, "navigator.mimeTypes"),
    userAgent: userAgentObject["158"]["userAgent"],
    maxTouchPoints: 0,
    platform: "MacIntel",
    connection: watch({
        effectiveType: "4g",
        rtt: 200,
        downlink: 10,
        saveData: false,
        onchange: null
    }, "navigator.connection"),
    plugins: watch({
        0: watch({
            name: "PDF Viewer",
            filename: "internal-pdf-viewer",
            description: "Portable Document Format",
            length: 2,

            0: watch({
                type: "application/pdf",
                suffixes: "pdf",
                description: "Portable Document Format",
                get enabledPlugin() {
                    return navigator.plugins[0];
                }
            }, "navigator.plugins[0][0]"),

            1: watch({
                type: "text/pdf",
                suffixes: "pdf",
                description: "Portable Document Format",
                get enabledPlugin() {
                    return navigator.plugins[0];
                }
            }, "navigator.plugins[0][1]")
        }, "navigator.plugins[0]"),
        1: watch({
            name: "Chrome PDF Viewer",
            filename: "internal-pdf-viewer",
            description: "Portable Document Format",
            length: 2,
            mimeTypes: [
                {
                    type: "application/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                },
                {
                    type: "text/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                }
            ]
        }, "navigator.plugins[1]"),
        2: watch({
            name: "Chromium PDF Viewer",
            filename: "internal-pdf-viewer",
            description: "Portable Document Format",
            length: 2,
            mimeTypes: [
                {
                    type: "application/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                },
                {
                    type: "text/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                }
            ]
        }, "navigator.plugins[2]"),
        3: watch({
            name: "Microsoft Edge PDF Viewer",
            filename: "internal-pdf-viewer",
            description: "Portable Document Format",
            length: 2,
            mimeTypes: [
                {
                    type: "application/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                },
                {
                    type: "text/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                }
            ]
        }, "navigator.plugins[3]"),
        4: watch({
            name: "WebKit built-in PDF",
            filename: "internal-pdf-viewer",
            description: "Portable Document Format",
            length: 2,
            mimeTypes: [
                {
                    type: "application/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                },
                {
                    type: "text/pdf",
                    suffixes: "pdf",
                    description: "Portable Document Format"
                }
            ]
        }, "navigator.plugins[4]"),
        item: function (index) {
            const i = index >>> 0;
            return this[i] ?? null;
        },
        refresh: function () {
            debugger;
        },
        length: 5,
    }, "navigator.plugins"),
    mediaSession: watch({}, "navigator.mediaSession"),
    deviceMemory: 16,
    hardwareConcurrency: 10,
    language: "zh-CN",
    languages: [
        "zh-CN",
        "zh"
    ],
    appVersion: userAgentObject["158"]["appVersion"],
    rtt: 50,
    doNotTrack: null,
    getGamepads: function () {
        debugger;
    },
    registerProtocolHandler: function () {
        debugger;
    },
    requestMediaKeySystemAccess: function () {
        debugger;
    },
    sendBeacon: function () {
        debugger;
    },
    vibrate: function () {
        debugger;
    },
    getBattery: function () {
        debugger;
    },
    javaEnabled: function () {
        return false;
    },
    query: function (arg) {
        debugger;
        return arg;
    },
    permissions: watch({
        query: function query(arg) {
            console.log("调用 ==> navigator.permissions.query", arg);
            if (typeof arg === "string") {
                return Promise.reject(new TypeError(
                    "Failed to execute 'query' on 'Permissions': " +
                    "parameter 1 is not of type 'object'."
                ));
            }

            if (arg?.name === "speaker" || arg?.name === "device-info" || arg?.name === "bluetooth" || arg?.name === "clipboard" || arg?.name === "accessibility-events") {
                return Promise.reject(new TypeError(
                    "Failed to execute 'query' on 'Permissions': " +
                    "Failed to read the 'name' property from 'PermissionDescriptor': " +
                    `The provided value '${arg.name}' is not a valid enum value of type PermissionName.`
                ));
            }

            if (arg?.name === "ambient-light-sensor") {
                return Promise.reject(new TypeError(
                    "Failed to execute 'query' on 'Permissions': " +
                    "GenericSensorExtraClasses flag is not enabled."
                ));
            }

            if (["magnetometer", "gyroscope", "accelerometer"].includes(arg?.name)) {
                return Promise.resolve(watch({
                    name: "sensors",
                    state: "granted",
                    onchange: null,
                    [Symbol.toStringTag]: "PermissionStatus"
                }, "navigator.permissions.query.result"));
            }

            debugger;
            // 其他权限尚待采集，显式暴露缺项
            return Promise.reject(
                new Error("待补权限：" + String(arg?.name))
            );
        }
    }, 'navigator.permissions'),
    webkitTemporaryStorage: watch({}, 'navigator.webkitTemporaryStorage'),
    serviceWorker: watch({}, 'navigator.serviceWorker'),
    storage: watch({
        estimate: function estimate() {
            // TODO 可能是动态值
            return Promise.resolve({
                quota: 10737418240,
                usage: 0,
                usageDetails: {}
            });
        }
    }, 'navigator.storage'),
    mediaDevices: watch({}, 'navigator.mediaDevices'),
    bluetooth: watch({}, 'navigator.bluetooth'),
    credentials: watch({}, 'navigator.credentials'),
};
const pluginsValue = navigator.plugins;
const getPlugins = function () {
    return pluginsValue;
};
set_func_name(getPlugins, "get plugins");
set_func_native(getPlugins);
Object.defineProperty(Navigator.prototype, "plugins", {
    get: getPlugins,
    enumerable: true,
    configurable: true
});
Object.setPrototypeOf(navigator, Navigator.prototype);
delete navigator.plugins;
for (let i = 0; i < navigator.plugins.length; i++) {
    const plugin = navigator.plugins[i];

    Object.defineProperty(navigator.plugins, plugin.name, {
        value: plugin,
        writable: false,
        enumerable: false,
        configurable: true
    });
}

const mimeTypesValue = navigator.mimeTypes;
const getMimeTypes = function () {
    return mimeTypesValue;
};
set_func_name(getMimeTypes, "get mimeTypes");
set_func_native(getMimeTypes);
Object.defineProperty(Navigator.prototype, "mimeTypes", {
    get: getMimeTypes,
    enumerable: true,
    configurable: true
});
delete navigator.mimeTypes;
// 移动到prototypy
const ownNavigatorDescriptors = Object.getOwnPropertyDescriptors(navigator);

for (const [key, descriptor] of Object.entries(ownNavigatorDescriptors)) {
    Object.defineProperty(Navigator.prototype, key, descriptor);
    delete navigator[key];
}


// 空的页面字体集合；原对象和 watch 代理共享同一份数据。
const documentFonts = (() => {
    const fontFaces = new WeakMap();
    const getFaces = receiver => {
        const faces = fontFaces.get(receiver);
        if (!faces) {
            throw new TypeError("Illegal invocation");
        }
        return faces;
    };

    FontFaceSet = class FontFaceSet {
        constructor(initialFaces = []) {
            fontFaces.set(this, new Set(initialFaces));
        }

        get size() {
            return getFaces(this).size;
        }

        values() {
            return getFaces(this).values();
        }
    };
    set_func_native(FontFaceSet);
    set_func_native(FontFaceSet.prototype.values);
    set_toString(FontFaceSet.prototype, "FontFaceSet");
    Object.defineProperty(FontFaceSet.prototype, "size", {enumerable: true});
    Object.defineProperty(FontFaceSet.prototype, "values", {enumerable: true});
    Object.defineProperty(FontFaceSet.prototype, Symbol.iterator, {
        value: FontFaceSet.prototype.values,
        writable: true,
        enumerable: false,
        configurable: true
    });

    const target = new FontFaceSet();
    const proxy = watch(target, "document.fonts");
    fontFaces.set(proxy, fontFaces.get(target));
    return proxy;
})();

document = {
    URL: "占位符href",
    location: location,
    fonts: documentFonts,
    activeElement: watch({}, "document.activeElement"),
    createElement: function createElement(tag_name) {
        let name = `document.createElement("${tag_name}")`;
        console.log(`调用 ==>`, name);
        switch (tag_name) {
            case "input": {
                return watch(domDocument.createElement(tag_name), name);
            }
            case "span":
                return watch({
                    nodeName: "SPAN",
                    parentNode: null,
                    style: watch({}, `${name}.style`),
                }, name);
            case "p":
                return watch({
                    nodeType: 1,
                    parentNode: null,
                }, name);
            case "div":
                return watch(domDocument.createElement(tag_name), name);
            case "iframe": {
                return watch(domDocument.createElement(tag_name), name);
            }
            case "canvas":
                return watch({
                    nodeType: 1,
                    parentNode: null,
                    remove: function remove() {
                        if (this.parentNode) {
                            this.parentNode.removeChild(this);
                        }
                    },
                    getContext: function getContext(arg) {
                        switch (arg) {
                            case "webgl":
                                return watch({
                                    DEPTH_BUFFER_BIT: 256,
                                    STENCIL_BUFFER_BIT: 1024,
                                    COLOR_BUFFER_BIT: 16384,
                                    POINTS: 0,
                                    LINES: 1,
                                    LINE_LOOP: 2,
                                    LINE_STRIP: 3,
                                    TRIANGLES: 4,
                                    TRIANGLE_STRIP: 5,
                                    TRIANGLE_FAN: 6,
                                    ZERO: 0,
                                    ONE: 1,
                                    SRC_COLOR: 768,
                                    ONE_MINUS_SRC_COLOR: 769,
                                    SRC_ALPHA: 770,
                                    ONE_MINUS_SRC_ALPHA: 771,
                                    DST_ALPHA: 772,
                                    ONE_MINUS_DST_ALPHA: 773,
                                    DST_COLOR: 774,
                                    ONE_MINUS_DST_COLOR: 775,
                                    SRC_ALPHA_SATURATE: 776,
                                    FUNC_ADD: 32774,
                                    BLEND_EQUATION: 32777,
                                    BLEND_EQUATION_RGB: 32777,
                                    BLEND_EQUATION_ALPHA: 34877,
                                    FUNC_SUBTRACT: 32778,
                                    FUNC_REVERSE_SUBTRACT: 32779,
                                    BLEND_DST_RGB: 32968,
                                    BLEND_SRC_RGB: 32969,
                                    BLEND_DST_ALPHA: 32970,
                                    BLEND_SRC_ALPHA: 32971,
                                    CONSTANT_COLOR: 32769,
                                    ONE_MINUS_CONSTANT_COLOR: 32770,
                                    CONSTANT_ALPHA: 32771,
                                    ONE_MINUS_CONSTANT_ALPHA: 32772,
                                    BLEND_COLOR: 32773,
                                    ARRAY_BUFFER: 34962,
                                    ELEMENT_ARRAY_BUFFER: 34963,
                                    ARRAY_BUFFER_BINDING: 34964,
                                    ELEMENT_ARRAY_BUFFER_BINDING: 34965,
                                    STREAM_DRAW: 35040,
                                    STATIC_DRAW: 35044,
                                    DYNAMIC_DRAW: 35048,
                                    BUFFER_SIZE: 34660,
                                    BUFFER_USAGE: 34661,
                                    CURRENT_VERTEX_ATTRIB: 34342,
                                    FRONT: 1028,
                                    BACK: 1029,
                                    FRONT_AND_BACK: 1032,
                                    TEXTURE_2D: 3553,
                                    CULL_FACE: 2884,
                                    BLEND: 3042,
                                    DITHER: 3024,
                                    STENCIL_TEST: 2960,
                                    DEPTH_TEST: 2929,
                                    SCISSOR_TEST: 3089,
                                    POLYGON_OFFSET_FILL: 32823,
                                    SAMPLE_ALPHA_TO_COVERAGE: 32926,
                                    SAMPLE_COVERAGE: 32928,
                                    NO_ERROR: 0,
                                    INVALID_ENUM: 1280,
                                    INVALID_VALUE: 1281,
                                    INVALID_OPERATION: 1282,
                                    OUT_OF_MEMORY: 1285,
                                    CW: 2304,
                                    CCW: 2305,
                                    LINE_WIDTH: 2849,
                                    ALIASED_POINT_SIZE_RANGE: 33901,
                                    ALIASED_LINE_WIDTH_RANGE: 33902,
                                    CULL_FACE_MODE: 2885,
                                    FRONT_FACE: 2886,
                                    DEPTH_RANGE: 2928,
                                    DEPTH_WRITEMASK: 2930,
                                    DEPTH_CLEAR_VALUE: 2931,
                                    DEPTH_FUNC: 2932,
                                    STENCIL_CLEAR_VALUE: 2961,
                                    STENCIL_FUNC: 2962,
                                    STENCIL_FAIL: 2964,
                                    STENCIL_PASS_DEPTH_FAIL: 2965,
                                    STENCIL_PASS_DEPTH_PASS: 2966,
                                    STENCIL_REF: 2967,
                                    STENCIL_VALUE_MASK: 2963,
                                    STENCIL_WRITEMASK: 2968,
                                    STENCIL_BACK_FUNC: 34816,
                                    STENCIL_BACK_FAIL: 34817,
                                    STENCIL_BACK_PASS_DEPTH_FAIL: 34818,
                                    STENCIL_BACK_PASS_DEPTH_PASS: 34819,
                                    STENCIL_BACK_REF: 36003,
                                    STENCIL_BACK_VALUE_MASK: 36004,
                                    STENCIL_BACK_WRITEMASK: 36005,
                                    VIEWPORT: 2978,
                                    SCISSOR_BOX: 3088,
                                    COLOR_CLEAR_VALUE: 3106,
                                    COLOR_WRITEMASK: 3107,
                                    UNPACK_ALIGNMENT: 3317,
                                    PACK_ALIGNMENT: 3333,
                                    MAX_TEXTURE_SIZE: 3379,
                                    MAX_VIEWPORT_DIMS: 3386,
                                    SUBPIXEL_BITS: 3408,
                                    RED_BITS: 3410,
                                    GREEN_BITS: 3411,
                                    BLUE_BITS: 3412,
                                    ALPHA_BITS: 3413,
                                    DEPTH_BITS: 3414,
                                    STENCIL_BITS: 3415,
                                    POLYGON_OFFSET_UNITS: 10752,
                                    POLYGON_OFFSET_FACTOR: 32824,
                                    TEXTURE_BINDING_2D: 32873,
                                    SAMPLE_BUFFERS: 32936,
                                    SAMPLES: 32937,
                                    SAMPLE_COVERAGE_VALUE: 32938,
                                    SAMPLE_COVERAGE_INVERT: 32939,
                                    COMPRESSED_TEXTURE_FORMATS: 34467,
                                    DONT_CARE: 4352,
                                    FASTEST: 4353,
                                    NICEST: 4354,
                                    GENERATE_MIPMAP_HINT: 33170,
                                    BYTE: 5120,
                                    UNSIGNED_BYTE: 5121,
                                    SHORT: 5122,
                                    UNSIGNED_SHORT: 5123,
                                    INT: 5124,
                                    UNSIGNED_INT: 5125,
                                    FLOAT: 5126,
                                    DEPTH_COMPONENT: 6402,
                                    ALPHA: 6406,
                                    RGB: 6407,
                                    RGBA: 6408,
                                    LUMINANCE: 6409,
                                    LUMINANCE_ALPHA: 6410,
                                    UNSIGNED_SHORT_4_4_4_4: 32819,
                                    UNSIGNED_SHORT_5_5_5_1: 32820,
                                    UNSIGNED_SHORT_5_6_5: 33635,
                                    FRAGMENT_SHADER: 35632,
                                    VERTEX_SHADER: 35633,
                                    MAX_VERTEX_ATTRIBS: 34921,
                                    MAX_VERTEX_UNIFORM_VECTORS: 36347,
                                    MAX_VARYING_VECTORS: 36348,
                                    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 35661,
                                    MAX_VERTEX_TEXTURE_IMAGE_UNITS: 35660,
                                    MAX_TEXTURE_IMAGE_UNITS: 34930,
                                    MAX_FRAGMENT_UNIFORM_VECTORS: 36349,
                                    SHADER_TYPE: 35663,
                                    DELETE_STATUS: 35712,
                                    LINK_STATUS: 35714,
                                    VALIDATE_STATUS: 35715,
                                    ATTACHED_SHADERS: 35717,
                                    ACTIVE_UNIFORMS: 35718,
                                    ACTIVE_ATTRIBUTES: 35721,
                                    SHADING_LANGUAGE_VERSION: 35724,
                                    CURRENT_PROGRAM: 35725,
                                    NEVER: 512,
                                    LESS: 513,
                                    EQUAL: 514,
                                    LEQUAL: 515,
                                    GREATER: 516,
                                    NOTEQUAL: 517,
                                    GEQUAL: 518,
                                    ALWAYS: 519,
                                    KEEP: 7680,
                                    REPLACE: 7681,
                                    INCR: 7682,
                                    DECR: 7683,
                                    INVERT: 5386,
                                    INCR_WRAP: 34055,
                                    DECR_WRAP: 34056,
                                    VENDOR: 7936,
                                    RENDERER: 7937,
                                    VERSION: 7938,
                                    NEAREST: 9728,
                                    LINEAR: 9729,
                                    NEAREST_MIPMAP_NEAREST: 9984,
                                    LINEAR_MIPMAP_NEAREST: 9985,
                                    NEAREST_MIPMAP_LINEAR: 9986,
                                    LINEAR_MIPMAP_LINEAR: 9987,
                                    TEXTURE_MAG_FILTER: 10240,
                                    TEXTURE_MIN_FILTER: 10241,
                                    TEXTURE_WRAP_S: 10242,
                                    TEXTURE_WRAP_T: 10243,
                                    TEXTURE: 5890,
                                    TEXTURE_CUBE_MAP: 34067,
                                    TEXTURE_BINDING_CUBE_MAP: 34068,
                                    TEXTURE_CUBE_MAP_POSITIVE_X: 34069,
                                    TEXTURE_CUBE_MAP_NEGATIVE_X: 34070,
                                    TEXTURE_CUBE_MAP_POSITIVE_Y: 34071,
                                    TEXTURE_CUBE_MAP_NEGATIVE_Y: 34072,
                                    TEXTURE_CUBE_MAP_POSITIVE_Z: 34073,
                                    TEXTURE_CUBE_MAP_NEGATIVE_Z: 34074,
                                    MAX_CUBE_MAP_TEXTURE_SIZE: 34076,
                                    TEXTURE0: 33984,
                                    TEXTURE1: 33985,
                                    TEXTURE2: 33986,
                                    TEXTURE3: 33987,
                                    TEXTURE4: 33988,
                                    TEXTURE5: 33989,
                                    TEXTURE6: 33990,
                                    TEXTURE7: 33991,
                                    TEXTURE8: 33992,
                                    TEXTURE9: 33993,
                                    TEXTURE10: 33994,
                                    TEXTURE11: 33995,
                                    TEXTURE12: 33996,
                                    TEXTURE13: 33997,
                                    TEXTURE14: 33998,
                                    TEXTURE15: 33999,
                                    TEXTURE16: 34000,
                                    TEXTURE17: 34001,
                                    TEXTURE18: 34002,
                                    TEXTURE19: 34003,
                                    TEXTURE20: 34004,
                                    TEXTURE21: 34005,
                                    TEXTURE22: 34006,
                                    TEXTURE23: 34007,
                                    TEXTURE24: 34008,
                                    TEXTURE25: 34009,
                                    TEXTURE26: 34010,
                                    TEXTURE27: 34011,
                                    TEXTURE28: 34012,
                                    TEXTURE29: 34013,
                                    TEXTURE30: 34014,
                                    TEXTURE31: 34015,
                                    ACTIVE_TEXTURE: 34016,
                                    REPEAT: 10497,
                                    CLAMP_TO_EDGE: 33071,
                                    MIRRORED_REPEAT: 33648,
                                    FLOAT_VEC2: 35664,
                                    FLOAT_VEC3: 35665,
                                    FLOAT_VEC4: 35666,
                                    INT_VEC2: 35667,
                                    INT_VEC3: 35668,
                                    INT_VEC4: 35669,
                                    BOOL: 35670,
                                    BOOL_VEC2: 35671,
                                    BOOL_VEC3: 35672,
                                    BOOL_VEC4: 35673,
                                    FLOAT_MAT2: 35674,
                                    FLOAT_MAT3: 35675,
                                    FLOAT_MAT4: 35676,
                                    SAMPLER_2D: 35678,
                                    SAMPLER_CUBE: 35680,
                                    VERTEX_ATTRIB_ARRAY_ENABLED: 34338,
                                    VERTEX_ATTRIB_ARRAY_SIZE: 34339,
                                    VERTEX_ATTRIB_ARRAY_STRIDE: 34340,
                                    VERTEX_ATTRIB_ARRAY_TYPE: 34341,
                                    VERTEX_ATTRIB_ARRAY_NORMALIZED: 34922,
                                    VERTEX_ATTRIB_ARRAY_POINTER: 34373,
                                    VERTEX_ATTRIB_ARRAY_BUFFER_BINDING: 34975,
                                    IMPLEMENTATION_COLOR_READ_TYPE: 35738,
                                    IMPLEMENTATION_COLOR_READ_FORMAT: 35739,
                                    COMPILE_STATUS: 35713,
                                    LOW_FLOAT: 36336,
                                    MEDIUM_FLOAT: 36337,
                                    HIGH_FLOAT: 36338,
                                    LOW_INT: 36339,
                                    MEDIUM_INT: 36340,
                                    HIGH_INT: 36341,
                                    FRAMEBUFFER: 36160,
                                    RENDERBUFFER: 36161,
                                    RGBA4: 32854,
                                    RGB5_A1: 32855,
                                    RGB565: 36194,
                                    DEPTH_COMPONENT16: 33189,
                                    STENCIL_INDEX8: 36168,
                                    DEPTH_STENCIL: 34041,
                                    RENDERBUFFER_WIDTH: 36162,
                                    RENDERBUFFER_HEIGHT: 36163,
                                    RENDERBUFFER_INTERNAL_FORMAT: 36164,
                                    RENDERBUFFER_RED_SIZE: 36176,
                                    RENDERBUFFER_GREEN_SIZE: 36177,
                                    RENDERBUFFER_BLUE_SIZE: 36178,
                                    RENDERBUFFER_ALPHA_SIZE: 36179,
                                    RENDERBUFFER_DEPTH_SIZE: 36180,
                                    RENDERBUFFER_STENCIL_SIZE: 36181,
                                    FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 36048,
                                    FRAMEBUFFER_ATTACHMENT_OBJECT_NAME: 36049,
                                    FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL: 36050,
                                    FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE: 36051,
                                    COLOR_ATTACHMENT0: 36064,
                                    DEPTH_ATTACHMENT: 36096,
                                    STENCIL_ATTACHMENT: 36128,
                                    DEPTH_STENCIL_ATTACHMENT: 33306,
                                    NONE: 0,
                                    FRAMEBUFFER_COMPLETE: 36053,
                                    FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 36054,
                                    FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT: 36055,
                                    FRAMEBUFFER_INCOMPLETE_DIMENSIONS: 36057,
                                    FRAMEBUFFER_UNSUPPORTED: 36061,
                                    FRAMEBUFFER_BINDING: 36006,
                                    RENDERBUFFER_BINDING: 36007,
                                    MAX_RENDERBUFFER_SIZE: 34024,
                                    INVALID_FRAMEBUFFER_OPERATION: 1286,
                                    UNPACK_FLIP_Y_WEBGL: 37440,
                                    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441,
                                    CONTEXT_LOST_WEBGL: 37442,
                                    UNPACK_COLORSPACE_CONVERSION_WEBGL: 37443,
                                    BROWSER_DEFAULT_WEBGL: 37444,
                                    drawingBufferFormat: "[Accessor]",
                                    RGB8: 32849,
                                    RGBA8: 32856,
                                    [Symbol("Symbol.toStringTag")]: "WebGLRenderingContext",
                                    getExtension: function getExtension(webglgetExtensionarg) {
                                        switch (webglgetExtensionarg) {
                                            case "WEBGL_debug_renderer_info":
                                                return watch({
                                                    UNMASKED_VENDOR_WEBGL: 37445,
                                                    UNMASKED_RENDERER_WEBGL: 37446,
                                                    [Symbol("Symbol.toStringTag")]: "WebGLDebugRendererInfo"
                                                }, name + `.getContext("${arg}")` + `.getExtension("${webglgetExtensionarg}")`)
                                            default:
                                                return watch({
                                                    loseContext: function closeContext() {
                                                        debugger
                                                    }
                                                }, name + `.getContext("${arg}")` + `.getExtension("${webglgetExtensionarg}")`)
                                        }
                                    },
                                    getParameter: function getParameter(webglgetParameterarg) {
                                        console.log(`document.createElement("canvas").getContext("webgl") . getParameter("${webglgetParameterarg}")`)
                                        switch (webglgetParameterarg) {
                                            case 37445:
                                                return "Google Inc. (Apple)"
                                            case 37446:
                                                return "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)";
                                            default:
                                                debugger;
                                                break;
                                        }
                                    }
                                }, name + `.getContext("${arg}")`)
                            case "2d": {
                                const serifWidth = 664.9198608398438;
                                const widths = {
                                    '72px "Helvetica Neue", serif': 680.615966796875,
                                    '72px "Geneva", serif': 714.62109375,
                                    '72px "BlinkMacSystemFont", serif': 640.564453125,
                                };

                                return watch({
                                    font: "10px sans-serif",
                                    measureText(text) {
                                        if (text === "mmmmmmmmmllllliii" && this.font.startsWith("72px ")) {
                                            return {width: widths[this.font] ?? serifWidth};
                                        }
                                        return {width: 96.37983703613281};
                                    },
                                }, name + `.getContext("${arg}")`);
                            }
                            case "webgl2":
                                return watch({
                                    drawingBufferColorSpace: "srgb",
                                    drawingBufferFormat: 32856,
                                    drawingBufferHeight: 150,
                                    drawingBufferWidth: 300,
                                    unpackColorSpace: "srgb",
                                    MAX_VERTEX_TEXTURE_IMAGE_UNITS: 35660,
                                    MAX_VARYING_VECTORS: 36348,
                                    MAX_VERTEX_UNIFORM_BLOCKS: 35371,
                                    MAX_VERTEX_OUTPUT_COMPONENTS: 37154,
                                    MAX_VARYING_COMPONENTS: 35659,
                                    MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: 35978,
                                    ALIASED_LINE_WIDTH_RANGE: 33902,
                                    ALIASED_POINT_SIZE_RANGE: 33901,
                                    MAX_TEXTURE_IMAGE_UNITS: 34930,
                                    MAX_FRAGMENT_UNIFORM_BLOCKS: 35373,
                                    MAX_FRAGMENT_INPUT_COMPONENTS: 37157,
                                    MIN_PROGRAM_TEXEL_OFFSET: 35076,
                                    MAX_PROGRAM_TEXEL_OFFSET: 35077,
                                    MAX_VIEWPORT_DIMS: 3386,
                                    MAX_TEXTURE_SIZE: 3379,
                                    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 35661,
                                    MAX_TEXTURE_LOD_BIAS: 34045,
                                    MAX_UNIFORM_BUFFER_BINDINGS: 35375,
                                    UNIFORM_BUFFER_OFFSET_ALIGNMENT: 35380,
                                    MAX_COMBINED_UNIFORM_BLOCKS: 35374,
                                    getExtension: function extension(arg11) {
                                        switch (arg11) {
                                            case "WEBGL_lose_context":
                                                return watch({
                                                    loseContext: function closeContext() {
                                                        return undefined;
                                                    }
                                                }, name + `.getContext("${arg}")` + `.getExtension("${arg11}")`)
                                            case "WEBGL_compressed_texture_pvrtc":
                                                return {
                                                    COMPRESSED_RGB_PVRTC_4BPPV1_IMG: 0x8C00,
                                                    COMPRESSED_RGB_PVRTC_2BPPV1_IMG: 0x8C01,
                                                    COMPRESSED_RGBA_PVRTC_4BPPV1_IMG: 0x8C02,
                                                    COMPRESSED_RGBA_PVRTC_2BPPV1_IMG: 0x8C03,
                                                };
                                            default:
                                                return null;
                                        }

                                    },
                                    getParameter: function getParameter(arg12) {
                                        console.log(`document.createElement("canvas").getContext("webgl2") . getParameter("${arg12}")`)
                                        switch (arg12) {
                                            case 35660:
                                                return 16
                                            case 36348:
                                                return 30
                                            case 35371:
                                                return 16
                                            case 37154:
                                                return 120
                                            case 35659:
                                                return 120
                                            case 35978:
                                                return 128
                                            case 33902: // ALIASED_LINE_WIDTH_RANGE
                                                return new Float32Array([1, 1]);
                                            case 33901: // ALIASED_POINT_SIZE_RANGE
                                                return new Float32Array([1, 511]);
                                            case 34930: // MAX_TEXTURE_IMAGE_UNITS
                                                return 16;
                                            case 35373: // MAX_FRAGMENT_UNIFORM_BLOCKS
                                                return 16;
                                            case 37157: // MAX_FRAGMENT_INPUT_COMPONENTS
                                                return 120;
                                            case 35076: // MIN_PROGRAM_TEXEL_OFFSET
                                                return -8;
                                            case 35077: // MAX_PROGRAM_TEXEL_OFFSET
                                                return 7;
                                            case 3386: // MAX_VIEWPORT_DIMS
                                                return new Int32Array([16384, 16384]);
                                            case 3379: // MAX_TEXTURE_SIZE
                                                return 16384;
                                            case 35661: // MAX_COMBINED_TEXTURE_IMAGE_UNITS
                                                return 32;
                                            case 34045: // MAX_TEXTURE_LOD_BIAS
                                                return 15;
                                            case 35375: // MAX_UNIFORM_BUFFER_BINDINGS
                                                return 32;
                                            case 35380: // UNIFORM_BUFFER_OFFSET_ALIGNMENT
                                                return 16;
                                            case 35374: // MAX_COMBINED_UNIFORM_BLOCKS
                                                return 32;
                                            default:
                                                debugger
                                                console.log("getParameter获取参数")
                                        }
                                    }
                                }, name + `.getContext("${arg}")`)

                            default:
                                debugger;
                        }

                    }
                }, name);
            case "audio":
                return watch({
                    nodeType: 1,
                    parentNode: null,
                    canPlayType: function canPlayType(arg) {
                        switch (arg) {
                            case "audio/mpeg":
                                return 'probably'
                            case `audio/mp4; codecs="mp4a.40.2"`:
                                return 'probably'
                            case `audio/ogg; codecs="vorbis"`:
                                return 'probably'
                            case `audio/webm; codecs="vorbis"`:
                                return 'probably'
                            default:
                                debugger
                        }
                    }
                }, name);
            case "video":
                return watch({
                    nodeType: 1,
                    parentNode: null,
                    canPlayType: function canPlayType(arg) {
                        switch (arg) {
                            case `video/mp4; codecs="avc1.42E01E"`:
                                return 'probably'
                            case `video/webm; codecs="vp8, vorbis"`:
                                return 'probably'
                            default:
                                debugger
                        }
                    }
                }, name);
        }
    },
    currentScript: watch({
        src: "占位符js_file_url",
    }, "currentScript"),
    addEventListener: addEventListener,
    getElementById: function (id) {
        console.log(`调用 ==> document.getElementById("${id}")`)
        return domDocument.getElementById(id);
    },
    removeChild: domDocument.removeChild.bind(domDocument),
    appendChild: domDocument.appendChild.bind(domDocument),
    head: watch(domDocument.head, 'document.head'),
    body: watch(domDocument.body, 'document.body'),
    documentElement: watch(domDocument.documentElement, 'document.documentElement'),
    hidden: false,
    webkitHidden: false,
    getElementsByTagName: function (name) {
        return domDocument.getElementsByTagName(name);
    },
    get cookie() {
        return domDocument.cookie;
    },
    set cookie(value) {
        domDocument.cookie = String(value);
    }
};
// 移动到原型上
Object.defineProperty(
    Document.prototype,
    'createElement',
    Object.getOwnPropertyDescriptor(document, 'createElement')
);

delete document.createElement;
Object.setPrototypeOf(document, Document.prototype);

const iframeWindows = new WeakMap();

const getContentWindow = function () {
    if (!(this instanceof HTMLIFrameElement)) {
        throw new TypeError("Illegal invocation");
    }
    return iframeWindows.get(this) ?? null;
};

set_func_name(getContentWindow, "get contentWindow");
set_func_native(getContentWindow);

Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    get: getContentWindow,
    enumerable: true,
    configurable: true,
});
const iframeLoading = new WeakMap();
const getLoading = function () {
    if (!(this instanceof HTMLIFrameElement)) {
        throw new TypeError("Illegal invocation");
    }

    return iframeLoading.get(this) ?? "auto";
};
const setLoading = function (value) {
    if (!(this instanceof HTMLIFrameElement)) {
        throw new TypeError("Illegal invocation");
    }

    const v = `${value}`.toLowerCase();
    iframeLoading.set(
        this,
        v === "lazy" || v === "eager" ? v : "auto"
    );
};
set_func_name(getLoading, "get loading");
set_func_name(setLoading, "set loading");
set_func_native(getLoading);
set_func_native(setLoading);
Object.defineProperty(HTMLIFrameElement.prototype, "loading", {
    get: getLoading,
    set: setLoading,
    enumerable: true,
    configurable: true
});


window = globalThis;

// 时间网格，有检测，在perf的s236、s239和s240都有
function installBrowserPerformanceNow(performanceObject) {
    // 保存原始高精度实现
    const nativeNow = performanceObject.now;

    /*
     * Chrome 的 now 位于 Performance 原型上。
     * 在当前 Node 实例的第一层原型上定义，可避免在 performance
     * 实例上出现额外的 own property。
     */
    const performancePrototype =
        Object.getPrototypeOf(performanceObject);

    let lastValue = 0;

    const browserNow = function now() {
        // 保留原方法的 receiver 校验与调用行为
        const rawValue = Reflect.apply(
            nativeNow,
            this,
            arguments
        );

        // 当前 Chrome 158 实测时间精度约为 0.1ms
        const quantizedValue =
            Math.floor(rawValue * 10) / 10;

        // 防止浮点或底层异常造成时间倒退
        if (quantizedValue < lastValue) {
            return lastValue;
        }

        lastValue = quantizedValue;
        return quantizedValue;
    };

    // 配合你当前的 Function.prototype.toString 兼容层
    set_func_native(browserNow);

    Object.defineProperty(
        performancePrototype,
        "now",
        {
            value: browserNow,

            // Chrome 158 的描述符实测值
            writable: true,
            enumerable: true,
            configurable: true
        }
    );
}

// 主 sensor 使用的 Node global performance
installBrowserPerformanceNow(window.performance);
// jsdom 页面中的 performance，避免两个 realm 分辨率不同
installBrowserPerformanceNow(domWindow.performance);


Object.defineProperty(window.performance, 'memory', {
    configurable: true,
    get() {
        const {heap_size_limit, total_physical_size, used_heap_size} =
            getHeapStatistics();
        const {external} = process.memoryUsage();

        return {
            jsHeapSizeLimit: heap_size_limit,
            totalJSHeapSize: total_physical_size + external,
            usedJSHeapSize: used_heap_size + external,
        };
    },
});
window.parseFloat = function (f) {
    let t = Number.parseFloat(f);
    return t;
};
window.matchMedia = function matchMedia(query) {
    let matches;

    switch (query) {
        case '(pointer:coarse)':
            matches = false;
            break;
        case '(max-width: 767px)':
            matches = window.innerWidth <= 767;
            break;
        case '(orientation: portrait)':
            matches = window.innerHeight >= window.innerWidth;
            break;
        default:
            return watch({}, 'matchMedia');
    }

    return watch({matches}, 'matchMedia');
};

window.devicePixelRatio = 1;
delete window.SharedArrayBuffer;

innerHeight = 1329;
innerWidth = 2504;
outerWidth = 2560;
outerHeight = 1410;


document = watch(document, "document");
Document = watch(Document, "Document");
globalThis = window = watch(window, "window");
location = watch(location, "location");
history = watch(history, "history");
navigator = watch(navigator, "navigator");
Navigator = watch(Navigator, "Navigator");
cookieStore = watch(cookieStore, "cookieStore");
localStorage = watch(localStorage, "localStorage");
chrome = watch(chrome, "window.chrome");
set_toString(window.navigator.plugins[0], 'Plugin');

const iframeProto = domWindow.HTMLIFrameElement.prototype;
const nativeContentWindow = Object.getOwnPropertyDescriptor(
    iframeProto, 'contentWindow'
);
const initializedFrames = new WeakSet();

Object.defineProperty(iframeProto, 'contentWindow', {
    ...nativeContentWindow,
    get() {
        const child = nativeContentWindow.get.call(this);
        if (child) sensorBridge.attachWindow(child);
        if (!child || initializedFrames.has(child)) return child;

        child.chrome = {
            loadTimes: undefined,
            csi: undefined,
            app: window.chrome.app,
        };

        for (const key of ['plugins', 'deviceMemory', 'webdriver', 'hardwareConcurrency']) {
            Object.defineProperty(child.Navigator.prototype, key, {
                configurable: true,
                enumerable: true,
                get() {
                    return window.navigator[key];
                },
            });
        }
        const canvasProto = child.HTMLCanvasElement.prototype;
        const nativeGetContext = canvasProto.getContext;

        canvasProto.getContext = function getContext(type, ...args) {
            if (type === 'webgl' || type === 'webgl2') {
                return window.document.createElement('canvas').getContext(type, ...args);
            }
            return nativeGetContext.call(this, type, ...args);
        };
        initializedFrames.add(child);

        return child;
    },
});
frames = watch(frames, "frames");
File = watch(File, "File");
PublicKeyCredential = watch(PublicKeyCredential, "PublicKeyCredential");
AuthenticatorResponse = watch(AuthenticatorResponse, "AuthenticatorResponse");
AuthenticatorAttestationResponse = watch(AuthenticatorAttestationResponse, "AuthenticatorAttestationResponse");
AuthenticatorAssertionResponse = watch(AuthenticatorAssertionResponse, "AuthenticatorAssertionResponse");
MediaMetadata = watch(MediaMetadata, "MediaMetadata");
AudioContext = watch(AudioContext, "window.AudioContext");
webkitAudioContext = watch(webkitAudioContext, "webkitAudioContext");
screen = watch(screen, "screen");
speechSynthesis = watch(speechSynthesis, "speechSynthesis");
sessionStorage = watch(sessionStorage, 'sessionStorage');
indexedDB = watch(indexedDB, 'indexedDB');


// akamai code

占位符js_code
