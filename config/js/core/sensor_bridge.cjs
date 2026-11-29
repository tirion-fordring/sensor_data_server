'use strict';
// Node 17. One process, one persistent SDK worker. No network in this module.
const wt = require('node:worker_threads');
const { Buffer: Bytes } = require('node:buffer');
const { URL: NodeURL } = require('node:url');
const nativeProcess = require('node:process');
const { performance: clock } = require('node:perf_hooks');
const path = require('node:path');
const later = queueMicrotask;
const { setImmediate: deferCompletion, setTimeout: delay, clearTimeout: cancelDelay } = require('node:timers');
const CAPACITY = 4 * 1024 * 1024;
const MOUSE_SEND_DELAY_MS = 100;
let runtime;
let workerFailed = false;

function error(code) { const e = new Error(code); e.code = code; return e; }

function controller() {
    const target = path.resolve(nativeProcess.argv[2] || '');
    let worker, pending = 0, count = 0, ended = false, started = false;
    let input = '';
    const emit = message => nativeProcess.stdout.write(JSON.stringify(message) + '\n');
    async function stop(code, message) {
        if (ended) return;
        ended = true;
        if (worker) await worker.terminate();
        nativeProcess.stdin.pause();
        nativeProcess.stdout.write(JSON.stringify(message) + '\n', () => nativeProcess.exit(code));
    }
    const fail = code => stop(1, { type: 'error', code });
    function receive(message) {
        if (!message || typeof message !== 'object') throw error('INVALID_FRAME');
        if (!started) {
            if (message.type !== 'init' || message.protocol !== 1) throw error('INIT_REQUIRED');
            if (message.expected !== null && (!Number.isInteger(message.expected) || message.expected < 1 || message.expected > 100)) throw error('BAD_EXPECTED_COUNT');
            const maxRequests = message.maxRequests ?? message.expected ?? 8;
            if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 100 ||
                (message.expected !== null && message.expected !== maxRequests)) throw error('BAD_MAX_REQUESTS');
            if (!(message.timeoutMs >= 100 && message.timeoutMs <= 300000)) throw error('BAD_TIMEOUT');
            if (!Array.isArray(message.cookies)) throw error('BAD_COOKIE_RECORDS');
            new NodeURL(message.documentUrl);
            started = true;
            worker = new wt.Worker(__filename, {
                workerData: { target, init: {...message,maxRequests} },
                stdout: true, stderr: true,
            });
            // SDK output never enters the JSONL protocol or credential-bearing logs.
            worker.stdout.resume();
            worker.stderr.resume();
            worker.on('error', () => fail('WORKER_EXCEPTION'));
            worker.on('exit', () => { if (!ended) fail('WORKER_EXIT_BEFORE_DONE'); });
            worker.on('message', item => {
                if (ended) return;
                if (item.type === 'request') {
                    if (pending || item.seq !== count + 1 || item.seq > maxRequests) return fail('REQUEST_ORDER_ERROR');
                    count = pending = item.seq;
                    emit(item);
                } else if (item.type === 'done') {
                    if (pending || count < 1 || count > maxRequests || item.count !== count ||
                        (message.expected !== null && count !== message.expected)) return fail('INCOMPLETE_DONE');
                    stop(0, item);
                } else if (item.type === 'error') {
                    fail(/^BRIDGE_[A-Z_]+$/.test(item.code || '') ? item.code : 'WORKER_FAILURE');
                } else fail('INVALID_WORKER_FRAME');
            });
            emit({ type: 'ready', protocol: 1, pid: nativeProcess.pid });
            return;
        }
        if (message.type === 'abort') { fail('PYTHON_ABORT'); return; }
        if (message.type !== 'response' || !pending || message.seq !== pending) throw error('RESPONSE_ORDER_ERROR');
        if (!Number.isInteger(message.status) || message.status < 100 || message.status > 599) throw error('INVALID_HTTP_STATUS');
        if (typeof message.body !== 'string' || !Array.isArray(message.cookieBatches) || !Array.isArray(message.headers)) throw error('INVALID_RESPONSE');
        const encoded = Bytes.from(JSON.stringify(message));
        if (encoded.length > CAPACITY) throw error('RESPONSE_TOO_LARGE');
        pending = 0;
        worker.postMessage(message);
    }
    nativeProcess.stdin.setEncoding('utf8');
    nativeProcess.stdin.on('data', chunk => {
        if (ended) return;
        input += chunk;
        if (Bytes.byteLength(input) > CAPACITY * 2) { fail('INPUT_TOO_LARGE'); return; }
        let pos;
        while (!ended && (pos = input.indexOf('\n')) >= 0) {
            const line = input.slice(0, pos); input = input.slice(pos + 1);
            try { receive(JSON.parse(line)); }
            catch (e) { fail(e.code || 'INVALID_JSON_FRAME'); }
        }
    });
    nativeProcess.stdin.on('end', () => { if (!ended) fail('STDIN_CLOSED'); });
    nativeProcess.stdin.on('error', () => fail('STDIN_ERROR'));
    nativeProcess.stdout.on('error', () => { if (worker) worker.terminate(); nativeProcess.exit(1); });
}

function makeRuntime() {
    const { CookieJar } = require('jsdom');
    const { Cookie } = require('tough-cookie');
    const { init } = wt.workerData;
    const jar = new CookieJar();
    const listeners = new Map();
    const attachedWindows = new WeakSet();
    let seq = 0, revision = 0, finished = false;
    const requestQueue = [];
    let activeRequest = null, sendTimer = null, responseTimer = null;
    let dispatchScheduled = false;
    let finishRequested = false, pendingCallbacks = 0;
    let completionScheduled = false;
    let lastMouseEventAt = null;
    function completeIfReady() {
        if (!finishRequested || finished || workerFailed || activeRequest || requestQueue.length || pendingCallbacks !== 0 || completionScheduled) return;
        completionScheduled = true;
        // Let callback-created Promise/queueMicrotask chains and rejected promises
        // settle before publishing done. This does not wait for arbitrary future timers.
        deferCompletion(() => {
            completionScheduled = false;
            if (!finishRequested || finished || workerFailed || activeRequest || requestQueue.length || pendingCallbacks !== 0) return;
            if (seq < 1 || seq !== revision || (init.expected !== null && seq !== init.expected)) throw error('BRIDGE_PREMATURE_FINISH');
            finished = true;
            wt.parentPort.postMessage({type:'done',count:seq,cookieRevision:revision,
                pid:nativeProcess.pid,threadId:wt.threadId,cookies:records()});
        });
    }
    function enqueueCallback(callback) {
        pendingCallbacks++;
        later(() => {
            let completed = false;
            try { callback(); completed = true; }
            finally {
                pendingCallbacks--;
                // A thrown callback must report failure, never a premature done.
                if (completed) {
                    scheduleDispatch();
                    completeIfReady();
                }
            }
        });
    }
    for (const r of init.cookies) {
        if (r.expires != null && r.expires * 1000 <= Date.now()) continue;
        const domain = String(r.domain || '').replace(/^\./, '');
        if (!domain) throw error('BRIDGE_COOKIE_DOMAIN_REQUIRED');
        const cookie = new Cookie({ key: r.name, value: r.value, domain,
            path: r.path || '/', hostOnly: r.hostOnly !== false,
            secure: !!r.secure, httpOnly: !!r.httpOnly,
            expires: r.expires == null ? 'Infinity' : new Date(r.expires * 1000),
            sameSite: r.sameSite || undefined });
        jar.setCookieSync(cookie, `https://${domain}${r.path || '/'}`, { http: true });
    }
    function records() {
        return jar.serializeSync().cookies.map(raw => Cookie.fromJSON(raw))
            .filter(c => c.expiryTime() > Date.now()).map(c => {
                const expiry = c.expiryTime();
                return { name: c.key, value: c.value, domain: c.domain, path: c.path,
                    hostOnly: c.hostOnly !== false, secure: !!c.secure, httpOnly: !!c.httpOnly,
                    expires: Number.isFinite(expiry) ? Math.floor(expiry / 1000) : null,
                    sameSite: c.sameSite || null };
            }).filter(c => c.expires == null || c.expires * 1000 > Date.now());
    }
    const visible = () => new Map(jar.getCookiesSync(init.documentUrl, { http: false }).map(c =>
        [JSON.stringify([c.domain,c.path,c.key]), { name:c.key,value:c.value,domain:c.domain,path:c.path }]));
    const store = {
        onchange: null,
        addEventListener(type, listener, options) {
            if (type === 'change' && listener && !listeners.has(listener)) listeners.set(listener, !!options?.once);
        },
        removeEventListener(type, listener) { if (type === 'change') listeners.delete(listener); },
    };
    function changes(before) {
        const after = visible(), changed = [], deleted = [];
        for (const [k,c] of after) if (!before.has(k) || before.get(k).value !== c.value) changed.push(c);
        for (const [k,c] of before) if (!after.has(k)) deleted.push({name:c.name,domain:c.domain,path:c.path});
        if (!changed.length && !deleted.length) return;
        enqueueCallback(() => {
            const event = { type:'change', changed, deleted, target:store };
            if (typeof store.onchange === 'function') store.onchange.call(store,event);
            for (const [listener,once] of [...listeners]) {
                if (once) listeners.delete(listener);
                if (typeof listener === 'function') listener.call(store,event);
                else listener.handleEvent?.(event);
            }
        });
    }
    const setCookie = jar.setCookieSync.bind(jar);
    function writeCookie(value,url,options={}) {
        const c=value instanceof Cookie?value:Cookie.parse(String(value),{loose:true});
        // tough-cookie 4 preserves an old creation timestamp when replacing a cookie.
        // Resolve Max-Age at receipt time so replacement does not reuse that old clock.
        if(c && typeof c.maxAge==='number' && Number.isFinite(c.maxAge)) {
            c.expires=new Date(c.maxAge<=0?0:Math.min(8640000000000000,Date.now()+c.maxAge*1000));
            c.maxAge=null;
        }
        return setCookie(c||value,url,options);
    }
    let batch = false;
    jar.setCookieSync = function (...args) {
        const before = batch ? null : visible();
        const result = writeCookie(...args);
        if (before) changes(before);
        return result;
    };
    function applyResponse(response) {
        const before = visible(); batch = true;
        try {
            for (const entry of response.cookieBatches) {
                const url = new NodeURL(entry.url).href;
                for (const header of entry.setCookies) writeCookie(header, url, { http:true, ignoreError:true });
            }
        } finally { batch = false; }
        revision++;
        changes(before);
    }
    function mouseSendDeadline(requestSeq) {
        return requestSeq >= 3 && lastMouseEventAt !== null
            ? lastMouseEventAt + MOUSE_SEND_DELAY_MS : clock.now();
    }
    function scheduleDispatch() {
        if (dispatchScheduled || workerFailed || finished) return;
        dispatchScheduled = true;
        // Preserve FIFO HTTP transport, but let SDK callbacks/microtasks finish
        // before selecting the next request's current Cookie header.
        deferCompletion(() => {
            dispatchScheduled = false;
            dispatchNext();
        });
    }
    function dispatchNext() {
        if (workerFailed || finished || activeRequest || sendTimer || pendingCallbacks || !requestQueue.length) return;
        const entry = requestQueue[0];
        const remaining = entry.notBefore - clock.now();
        if (remaining > 0) {
            sendTimer = delay(() => {
                sendTimer = null;
                dispatchNext(); // Recheck in case the timer woke before the deadline.
            }, Math.ceil(remaining));
            return;
        }
        activeRequest = requestQueue.shift();
        responseTimer = delay(() => {
            responseTimer = null;
            throw error('BRIDGE_RESPONSE_TIMEOUT');
        }, init.timeoutMs);
        wt.parentPort.postMessage({ type:'request',seq:entry.seq,cookieRevision:revision,
            pid:nativeProcess.pid,threadId:wt.threadId, ...entry.request,
            cookieHeader:jar.getCookieStringSync(entry.request.url,{http:true}),cookies:records() });
    }
    function exchange(request, deliver) {
        if (finished || workerFailed) throw error('BRIDGE_REQUEST_AFTER_FINISH');
        if (seq >= init.maxRequests) throw error('BRIDGE_REQUEST_LIMIT');
        ++seq;
        // Capture the originating event deadline now: later mouse events must
        // not postpone a request already generated by the SDK.
        requestQueue.push({seq,notBefore:mouseSendDeadline(seq),request,deliver});
        scheduleDispatch();
    }
    function receiveResponse(response) {
        if (workerFailed) return;
        if (!activeRequest || response.type !== 'response' || response.seq !== activeRequest.seq)
            throw error('BRIDGE_RESPONSE_SEQUENCE');
        cancelDelay(responseTimer);
        responseTimer = null;
        const entry = activeRequest;
        applyResponse(response);
        activeRequest = null;
        entry.deliver(response);
        scheduleDispatch();
        completeIfReady();
    }
    const bridge = {
        cookieJar:jar, cookieStore:store,
        // Legacy diagnostic counter: network waits no longer block this worker.
        get blockedMs() { return 0; },
        markMouseEvent() { lastMouseEventAt = clock.now(); },
        attachWindow(win) {
            if (!win || attachedWindows.has(win)) return;
            attachedWindows.add(win);
            const proto=win.Document.prototype;
            const original=Object.getOwnPropertyDescriptor(proto,'cookie');
            function inheritedURL(doc) {
                let current=doc.defaultView;
                for(let depth=0;current && depth<32;depth++) {
                    const url=current.document.URL;
                    if(url!=='about:blank' && url!=='about:srcdoc') return url;
                    if(current.parent===current) break;
                    current=current.parent;
                }
                return null;
            }
            // jsdom 22's about:blank frame cookie accessor uses the literal blank URL.
            // Only inherited blank/srcdoc documents need this scoped compatibility path.
            Object.defineProperty(proto,'cookie',{...original,
                get() {
                    if(this.URL!=='about:blank' && this.URL!=='about:srcdoc') return original.get.call(this);
                    const url=inheritedURL(this);
                    return url ? jar.getCookieStringSync(url,{http:false}) : original.get.call(this);
                },
                set(value) {
                    if(this.URL!=='about:blank' && this.URL!=='about:srcdoc') return original.set.call(this,value);
                    const url=inheritedURL(this);
                    if(url) jar.setCookieSync(String(value),url,{http:false,ignoreError:true});
                    else original.set.call(this,value);
                }
            });
            const iframeProto=win.HTMLIFrameElement.prototype;
            for(const key of ['contentWindow','contentDocument']) {
                const descriptor=Object.getOwnPropertyDescriptor(iframeProto,key);
                Object.defineProperty(iframeProto,key,{...descriptor,get() {
                        const value=descriptor.get.call(this);
                        const child=key==='contentWindow'?value:value?.defaultView;
                        if(child) bridge.attachWindow(child);
                        return value;
                    }});
            }
            for(let i=0;i<win.frames.length;i++) bridge.attachWindow(win.frames[i]);
        },
        bindDocument(mainDocument, domDocument) {
            bridge.attachWindow(domDocument.defaultView);
            Object.defineProperty(mainDocument,'cookie', {configurable:true,enumerable:true,
                get() { return domDocument.cookie; }, set(v) { domDocument.cookie=String(v); } });
        },
        createXHR(afterResponse) {
            let method, url, sent=false, requestHeaders={}, responseHeaders=[];
            const xhr = {readyState:0,status:0,statusText:'',responseText:'',response:'',responseURL:'',
                withCredentials:false,onreadystatechange:null,onload:null,onloadend:null,
                open(m,u,async=true) {
                    if(!async) throw error('BRIDGE_SYNC_XHR_UNSUPPORTED');
                    method=String(m).toUpperCase();url=new NodeURL(String(u),init.documentUrl).href;
                    xhr.readyState=1;
                },
                setRequestHeader(k,v) {requestHeaders[String(k).toLowerCase()]=String(v);},
                getResponseHeader(k) {
                    const key=String(k).toLowerCase();
                    if(key==='set-cookie'||key==='set-cookie2') return null;
                    const all=responseHeaders.filter(([n])=>n.toLowerCase()===key).map(([,v])=>v);
                    return all.length?all.join(', '):null;
                },
                getAllResponseHeaders() {
                    return responseHeaders.filter(([n])=>!/^set-cookie2?$/i.test(n)).map(([n,v])=>`${n}: ${v}\r\n`).join('');
                },
                send(body) {
                    if(sent||!url||method!=='POST'||typeof body!=='string') throw error('BRIDGE_INVALID_SEND');
                    sent=true;
                    exchange({method,url,headers:{...requestHeaders},body}, response=>{
                        responseHeaders=response.headers;
                        xhr.status=response.status;xhr.statusText=response.statusText||'';
                        xhr.responseText=xhr.response=response.body;xhr.responseURL=response.url||url;
                        enqueueCallback(()=>{
                            xhr.readyState=4;
                            for(const type of ['readystatechange','load','loadend'])
                                if(typeof xhr['on'+type]==='function') xhr['on'+type].call(xhr,{type,target:xhr});
                            if(typeof afterResponse==='function') afterResponse(response.seq);
                        });
                    });
                },
            };
            return xhr;
        },
        finish() {
            if (finished || finishRequested) return;
            finishRequested = true;
            completeIfReady();
        },
        fail(code='BRIDGE_APPLICATION_FAILURE') { throw error(/^BRIDGE_[A-Z_]+$/.test(code)?code:'BRIDGE_APPLICATION_FAILURE'); },
    };
    wt.parentPort.on('message', receiveResponse);
    return bridge;
}

exports.getBridge = function () {
    if(!runtime) throw error('BRIDGE_START_WITH_CONTROLLER');
    return runtime;
};
if(require.main===module) {
    if(wt.isMainThread) controller();
    else {
        const fail=e=>{
            workerFailed = true;
            wt.parentPort.postMessage({type:'error',code:/^BRIDGE_[A-Z_]+$/.test(e?.code||'')?e.code:'BRIDGE_WORKER_FAILURE'});
        };
        nativeProcess.on('uncaughtException',fail);
        nativeProcess.on('unhandledRejection',fail);
        try {runtime=makeRuntime();require(wt.workerData.target);}
        catch(e) {
            workerFailed = true;
            wt.parentPort.postMessage({type:'error',code:/^BRIDGE_[A-Z_]+$/.test(e.code||'')?e.code:'BRIDGE_WORKER_START_FAILED'});
        }
    }
}
