'use strict';

const wt = require('node:worker_threads');
const {Buffer: Bytes} = require('node:buffer');
const {URL: NodeURL} = require('node:url');
const nativeProcess = require('node:process');
const {performance: clock} = require('node:perf_hooks');
const path = require('node:path');
const later = queueMicrotask;
const {
    setImmediate: deferCompletion,
    setTimeout: delay,
    clearTimeout: cancelDelay,
} = require('node:timers');

const CAPACITY = 8 * 1024 * 1024;
const MOUSE_SEND_DELAY_MS = 100;
let runtime;
let workerFailed = false;

function error(code) {
    const value = new Error(code);
    value.code = code;
    return value;
}

function controller() {
    const target = path.resolve(nativeProcess.argv[2] || '');
    let worker;
    let pending = 0;
    let count = 0;
    let ended = false;
    let started = false;
    let input = '';

    const emit = message => {
        nativeProcess.stdout.write(JSON.stringify(message) + '\n');
    };
    async function stop(code, message) {
        if (ended) return;
        ended = true;
        if (worker) await worker.terminate();
        nativeProcess.stdin.pause();
        nativeProcess.stdout.write(
            JSON.stringify(message) + '\n',
            () => nativeProcess.exit(code),
        );
    }
    const fail = code => stop(1, {type: 'error', code});

    function receive(message) {
        if (!message || typeof message !== 'object') {
            throw error('INVALID_FRAME');
        }
        if (!started) {
            if (message.type !== 'init' || message.protocol !== 2) {
                throw error('INIT_REQUIRED');
            }
            if (!Array.isArray(message.cookies)) {
                throw error('BAD_COOKIE_RECORDS');
            }
            new NodeURL(message.documentUrl);
            started = true;
            worker = new wt.Worker(__filename, {
                workerData: {target, init: message},
                stdout: true,
                stderr: true,
            });
            worker.stdout.resume();
            worker.stderr.resume();
            worker.on('error', () => fail('WORKER_EXCEPTION'));
            worker.on('exit', () => {
                if (!ended) fail('WORKER_EXIT_BEFORE_DONE');
            });
            worker.on('message', item => {
                if (ended) return;
                if (item.type === 'request') {
                    if (pending || item.seq !== count + 1) {
                        fail('REQUEST_ORDER_ERROR');
                        return;
                    }
                    count = pending = item.seq;
                    emit(item);
                } else if (item.type === 'done') {
                    if (pending || item.count !== count) {
                        fail('INCOMPLETE_DONE');
                        return;
                    }
                    stop(0, item);
                } else if (item.type === 'error') {
                    fail(
                        /^BRIDGE_[A-Z_]+$/.test(item.code || '')
                            ? item.code
                            : 'WORKER_FAILURE',
                    );
                } else {
                    fail('INVALID_WORKER_FRAME');
                }
            });
            emit({type: 'ready', protocol: 2, pid: nativeProcess.pid});
            return;
        }

        if (message.type === 'abort') {
            fail('PYTHON_ABORT');
            return;
        }
        if (
            message.type !== 'resume'
            || !pending
            || message.seq !== pending
            || !Array.isArray(message.cookies)
        ) {
            throw error('RESUME_ORDER_ERROR');
        }
        const encoded = Bytes.from(JSON.stringify(message));
        if (encoded.length > CAPACITY) throw error('RESUME_TOO_LARGE');
        pending = 0;
        worker.postMessage(message);
    }

    nativeProcess.stdin.setEncoding('utf8');
    nativeProcess.stdin.on('data', chunk => {
        if (ended) return;
        input += chunk;
        if (Bytes.byteLength(input) > CAPACITY * 2) {
            fail('INPUT_TOO_LARGE');
            return;
        }
        let position;
        while (!ended && (position = input.indexOf('\n')) >= 0) {
            const line = input.slice(0, position);
            input = input.slice(position + 1);
            try {
                receive(JSON.parse(line));
            } catch (caught) {
                fail(caught.code || 'INVALID_JSON_FRAME');
            }
        }
    });
    nativeProcess.stdin.on('end', () => {
        if (!ended) fail('STDIN_CLOSED');
    });
    nativeProcess.stdin.on('error', () => fail('STDIN_ERROR'));
    nativeProcess.stdout.on('error', () => {
        if (worker) worker.terminate();
        nativeProcess.exit(1);
    });
}

function makeRuntime() {
    const {CookieJar} = require('jsdom');
    const {Cookie} = require('tough-cookie');
    const {init} = wt.workerData;
    const jar = new CookieJar();
    const listeners = new Map();
    const attachedWindows = new WeakSet();
    let seq = 0;
    let revision = 0;
    let finished = false;
    let finishRequested = false;
    let pendingCallbacks = 0;
    let completionScheduled = false;
    let activeRequest = null;
    let sendTimer = null;
    let dispatchScheduled = false;
    let lastMouseEventAt = null;
    const requestQueue = [];

    function records() {
        return jar.serializeSync().cookies
            .map(raw => Cookie.fromJSON(raw))
            .filter(cookie => cookie.expiryTime() > Date.now())
            .map(cookie => {
                const expiry = cookie.expiryTime();
                return {
                    name: cookie.key,
                    value: cookie.value,
                    domain: cookie.domain,
                    path: cookie.path,
                    hostOnly: cookie.hostOnly !== false,
                    secure: !!cookie.secure,
                    httpOnly: !!cookie.httpOnly,
                    expires: Number.isFinite(expiry)
                        ? Math.floor(expiry / 1000)
                        : null,
                    sameSite: cookie.sameSite || null,
                };
            });
    }

    const visible = () => new Map(
        jar.getCookiesSync(init.documentUrl, {http: false}).map(cookie => [
            JSON.stringify([cookie.domain, cookie.path, cookie.key]),
            {
                name: cookie.key,
                value: cookie.value,
                domain: cookie.domain,
                path: cookie.path,
            },
        ]),
    );
    const store = {
        onchange: null,
        addEventListener(type, listener, options) {
            if (type === 'change' && listener && !listeners.has(listener)) {
                listeners.set(listener, !!options?.once);
            }
        },
        removeEventListener(type, listener) {
            if (type === 'change') listeners.delete(listener);
        },
    };

    function enqueueCallback(callback) {
        pendingCallbacks += 1;
        later(() => {
            let completed = false;
            try {
                callback();
                completed = true;
            } finally {
                pendingCallbacks -= 1;
                if (completed) {
                    scheduleDispatch();
                    completeIfReady();
                }
            }
        });
    }

    function changes(before) {
        const after = visible();
        const changed = [];
        const deleted = [];
        for (const [key, cookie] of after) {
            if (!before.has(key) || before.get(key).value !== cookie.value) {
                changed.push(cookie);
            }
        }
        for (const [key, cookie] of before) {
            if (!after.has(key)) {
                deleted.push({
                    name: cookie.name,
                    domain: cookie.domain,
                    path: cookie.path,
                });
            }
        }
        if (!changed.length && !deleted.length) return;
        enqueueCallback(() => {
            const event = {type: 'change', changed, deleted, target: store};
            if (typeof store.onchange === 'function') {
                store.onchange.call(store, event);
            }
            for (const [listener, once] of [...listeners]) {
                if (once) listeners.delete(listener);
                if (typeof listener === 'function') listener.call(store, event);
                else listener.handleEvent?.(event);
            }
        });
    }

    function loadCookieRecords(cookieRecords, replace) {
        const before = visible();
        if (replace) jar.removeAllCookiesSync();
        for (const record of cookieRecords) {
            if (record.expires != null && record.expires * 1000 <= Date.now()) {
                continue;
            }
            const domain = String(record.domain || '').replace(/^\./, '');
            if (!domain) throw error('BRIDGE_COOKIE_DOMAIN_REQUIRED');
            const cookie = new Cookie({
                key: record.name,
                value: record.value,
                domain,
                path: record.path || '/',
                hostOnly: record.hostOnly !== false,
                secure: !!record.secure,
                httpOnly: !!record.httpOnly,
                expires: record.expires == null
                    ? 'Infinity'
                    : new Date(record.expires * 1000),
                sameSite: record.sameSite || undefined,
            });
            jar.setCookieSync(
                cookie,
                `https://${domain}${record.path || '/'}`,
                {http: true},
            );
        }
        if (replace) changes(before);
    }
    loadCookieRecords(init.cookies, false);

    function completeIfReady() {
        if (
            !finishRequested
            || finished
            || workerFailed
            || activeRequest
            || requestQueue.length
            || pendingCallbacks !== 0
            || completionScheduled
        ) return;
        completionScheduled = true;
        deferCompletion(() => {
            completionScheduled = false;
            if (
                !finishRequested
                || finished
                || workerFailed
                || activeRequest
                || requestQueue.length
                || pendingCallbacks !== 0
            ) return;
            if (seq !== revision) throw error('BRIDGE_PREMATURE_FINISH');
            finished = true;
            wt.parentPort.postMessage({
                type: 'done',
                count: seq,
                cookieRevision: revision,
                pid: nativeProcess.pid,
                threadId: wt.threadId,
                cookies: records(),
            });
        });
    }

    function mouseSendDeadline(requestSeq) {
        return requestSeq >= 3 && lastMouseEventAt !== null
            ? lastMouseEventAt + MOUSE_SEND_DELAY_MS
            : clock.now();
    }

    function scheduleDispatch() {
        if (dispatchScheduled || workerFailed || finished) return;
        dispatchScheduled = true;
        deferCompletion(() => {
            dispatchScheduled = false;
            dispatchNext();
        });
    }

    function dispatchNext() {
        if (
            workerFailed
            || finished
            || activeRequest
            || sendTimer
            || pendingCallbacks
            || !requestQueue.length
        ) return;
        const entry = requestQueue[0];
        const remaining = entry.notBefore - clock.now();
        if (remaining > 0) {
            sendTimer = delay(() => {
                sendTimer = null;
                dispatchNext();
            }, Math.ceil(remaining));
            return;
        }
        activeRequest = requestQueue.shift();
        wt.parentPort.postMessage({
            type: 'request',
            seq: entry.seq,
            cookieRevision: revision,
            pid: nativeProcess.pid,
            threadId: wt.threadId,
            ...entry.request,
            cookieHeader: jar.getCookieStringSync(entry.request.url, {http: true}),
            cookies: records(),
        });
    }

    function exchange(request, deliver) {
        if (finished || workerFailed) {
            throw error('BRIDGE_REQUEST_AFTER_FINISH');
        }
        seq += 1;
        requestQueue.push({
            seq,
            notBefore: mouseSendDeadline(seq),
            request,
            deliver,
        });
        scheduleDispatch();
    }

    function receiveResume(message) {
        if (workerFailed) return;
        if (
            !activeRequest
            || message.type !== 'resume'
            || message.seq !== activeRequest.seq
            || !Array.isArray(message.cookies)
        ) throw error('BRIDGE_RESUME_SEQUENCE');
        const entry = activeRequest;
        loadCookieRecords(message.cookies, true);
        revision += 1;
        activeRequest = null;
        entry.deliver({
            type: 'response',
            seq: message.seq,
            status: 200,
            statusText: 'OK',
            body: '',
            url: entry.request.url,
            headers: [],
            cookieBatches: [],
        });
        scheduleDispatch();
        completeIfReady();
    }

    const bridge = {
        cookieJar: jar,
        cookieStore: store,
        get blockedMs() {
            return 0;
        },
        markMouseEvent() {
            lastMouseEventAt = clock.now();
        },
        attachWindow(win) {
            if (!win || attachedWindows.has(win)) return;
            attachedWindows.add(win);
            const proto = win.Document.prototype;
            const original = Object.getOwnPropertyDescriptor(proto, 'cookie');
            function inheritedURL(doc) {
                let current = doc.defaultView;
                for (let depth = 0; current && depth < 32; depth += 1) {
                    const url = current.document.URL;
                    if (url !== 'about:blank' && url !== 'about:srcdoc') return url;
                    if (current.parent === current) break;
                    current = current.parent;
                }
                return null;
            }
            Object.defineProperty(proto, 'cookie', {
                ...original,
                get() {
                    if (this.URL !== 'about:blank' && this.URL !== 'about:srcdoc') {
                        return original.get.call(this);
                    }
                    const url = inheritedURL(this);
                    return url
                        ? jar.getCookieStringSync(url, {http: false})
                        : original.get.call(this);
                },
                set(value) {
                    if (this.URL !== 'about:blank' && this.URL !== 'about:srcdoc') {
                        return original.set.call(this, value);
                    }
                    const url = inheritedURL(this);
                    if (url) {
                        jar.setCookieSync(String(value), url, {
                            http: false,
                            ignoreError: true,
                        });
                        return undefined;
                    }
                    return original.set.call(this, value);
                },
            });
            const iframeProto = win.HTMLIFrameElement.prototype;
            for (const key of ['contentWindow', 'contentDocument']) {
                const descriptor = Object.getOwnPropertyDescriptor(iframeProto, key);
                Object.defineProperty(iframeProto, key, {
                    ...descriptor,
                    get() {
                        const value = descriptor.get.call(this);
                        const child = key === 'contentWindow'
                            ? value
                            : value?.defaultView;
                        if (child) bridge.attachWindow(child);
                        return value;
                    },
                });
            }
            for (let index = 0; index < win.frames.length; index += 1) {
                bridge.attachWindow(win.frames[index]);
            }
        },
        bindDocument(mainDocument, domDocument) {
            bridge.attachWindow(domDocument.defaultView);
            Object.defineProperty(mainDocument, 'cookie', {
                configurable: true,
                enumerable: true,
                get() {
                    return domDocument.cookie;
                },
                set(value) {
                    domDocument.cookie = String(value);
                },
            });
        },
        createXHR(afterResponse) {
            let method;
            let url;
            let sent = false;
            let requestHeaders = {};
            let responseHeaders = [];
            const xhr = {
                readyState: 0,
                status: 0,
                statusText: '',
                responseText: '',
                response: '',
                responseURL: '',
                withCredentials: false,
                onreadystatechange: null,
                onload: null,
                onloadend: null,
                open(nextMethod, nextURL, async = true) {
                    if (!async) throw error('BRIDGE_SYNC_XHR_UNSUPPORTED');
                    method = String(nextMethod).toUpperCase();
                    url = new NodeURL(String(nextURL), init.documentUrl).href;
                    xhr.readyState = 1;
                },
                setRequestHeader(key, value) {
                    requestHeaders[String(key).toLowerCase()] = String(value);
                },
                getResponseHeader(key) {
                    const normalized = String(key).toLowerCase();
                    if (normalized === 'set-cookie' || normalized === 'set-cookie2') {
                        return null;
                    }
                    const values = responseHeaders
                        .filter(([name]) => name.toLowerCase() === normalized)
                        .map(([, value]) => value);
                    return values.length ? values.join(', ') : null;
                },
                getAllResponseHeaders() {
                    return responseHeaders
                        .filter(([name]) => !/^set-cookie2?$/i.test(name))
                        .map(([name, value]) => `${name}: ${value}\r\n`)
                        .join('');
                },
                send(body) {
                    if (sent || !url || method !== 'POST' || typeof body !== 'string') {
                        throw error('BRIDGE_INVALID_SEND');
                    }
                    sent = true;
                    exchange(
                        {method, url, headers: {...requestHeaders}, body},
                        response => {
                            responseHeaders = response.headers;
                            xhr.status = response.status;
                            xhr.statusText = response.statusText || '';
                            xhr.responseText = xhr.response = response.body;
                            xhr.responseURL = response.url || url;
                            enqueueCallback(() => {
                                xhr.readyState = 4;
                                for (const type of [
                                    'readystatechange',
                                    'load',
                                    'loadend',
                                ]) {
                                    if (typeof xhr[`on${type}`] === 'function') {
                                        xhr[`on${type}`].call(xhr, {type, target: xhr});
                                    }
                                }
                                if (typeof afterResponse === 'function') {
                                    afterResponse(response.seq);
                                }
                            });
                        },
                    );
                },
            };
            return xhr;
        },
        finish() {
            if (finished || finishRequested) return;
            finishRequested = true;
            completeIfReady();
        },
        fail(code = 'BRIDGE_APPLICATION_FAILURE') {
            throw error(
                /^BRIDGE_[A-Z_]+$/.test(code)
                    ? code
                    : 'BRIDGE_APPLICATION_FAILURE',
            );
        },
    };

    wt.parentPort.on('message', receiveResume);
    return bridge;
}

exports.getBridge = function getBridge() {
    if (!runtime) throw error('BRIDGE_START_WITH_CONTROLLER');
    return runtime;
};

if (require.main === module) {
    if (wt.isMainThread) {
        controller();
    } else {
        const fail = caught => {
            if (workerFailed) return;
            workerFailed = true;
            wt.parentPort.postMessage({
                type: 'error',
                code: /^BRIDGE_[A-Z_]+$/.test(caught?.code || '')
                    ? caught.code
                    : 'BRIDGE_WORKER_FAILURE',
            });
        };
        nativeProcess.on('uncaughtException', fail);
        nativeProcess.on('unhandledRejection', fail);
        try {
            runtime = makeRuntime();
            require(wt.workerData.target);
        } catch (caught) {
            fail(caught);
        }
    }
}
