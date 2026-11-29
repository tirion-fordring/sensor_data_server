'use strict';
// Per-window, inline CSS system-color adapter. Requires the existing CSSOM
// compatibility installer first. Does not patch cssstyle/jsdom globally or
// implement a browser theme service, full stylesheet cascade, var() or pseudo
// element styles. Theme values are explicit configuration, never packet fields.
const values = require('./css-system-color-values');
const { getComputedOrUsedColor } = require('jsdom/lib/jsdom/living/helpers/colors');
const installed = new WeakMap();

function installSystemColors(window, theme) {
    if (installed.has(window)) return installed.get(window);
    const palette = {};
    for (const [keyword, key] of [['accentcolor', 'accentColor'], ['-webkit-focus-ring-color', 'focusRingColor']]) {
        const parsed = values.color(theme?.[key]);
        if (!parsed || values.systems.has(parsed) || values.wide.has(parsed) || parsed === 'currentcolor') {
            throw new TypeError(`An explicit ordinary color is required for ${key}`);
        }
        palette[keyword] = getComputedOrUsedColor(parsed);
    }
    const Previous = window.CSSStyleDeclaration;
    const originalComputed = window.getComputedStyle;
    const originalClose = window.close;
    const styleDescriptors = [];
    const wrappers = new WeakMap();
    const operations = new WeakMap();
    const attribute = window.Element.prototype.getAttribute;
    let disposed = false;

    function forReceiver(receiver) {
        if (!wrappers.has(receiver)) {
            if (!(receiver instanceof Previous)) throw new TypeError('Expected a CSSStyleDeclaration receiver');
            wrap(receiver);
        }
        return operations.get(wrappers.get(receiver));
    }
    function setProperty(name, value, priority) { return forReceiver(this).set(name, value, priority); }
    function getPropertyValue(name) { return forReceiver(this).get(name); }
    function removeProperty(name) { return forReceiver(this).remove(name); }
    function getPropertyPriority(name) { return forReceiver(this).priority(name); }

    function wrap(style, element) {
        if (wrappers.has(style)) return wrappers.get(style);
        const originalSet = style.setProperty, originalRemove = style.removeProperty;
        const originalGet = style.getPropertyValue, originalStore = style._setProperty;
        const originalPriority = style.getPropertyPriority;
        const originalText = Object.getOwnPropertyDescriptor(Previous.prototype, 'cssText');
        const state = { attribute:undefined, busy:false, expandos:new Set() };
        const read = name => originalGet.call(style, name);
        const priority = name => originalPriority.call(style, name);
        function transaction(action, notify = true) {
            const callback = style._onChange;
            const wasBusy = state.busy; state.busy = true; style._onChange = () => {};
            try { action(); }
            finally {
                style._onChange = callback;
                if (notify) callback.call(style, style.cssText);
                if (element) state.attribute = attribute.call(element, 'style');
                state.busy = wasBusy;
            }
        }
        function clear() {
            for (const name of values.supported) originalRemove.call(style, name);
        }
        function apply(entries, cascade) {
            for (const entry of entries) for (const [name, value] of Object.entries(entry.values)) {
                if (cascade && priority(name) === 'important' && entry.priority !== 'important') continue;
                originalStore.call(style, name, value, entry.priority);
            }
        }
        function sync() {
            if (!element || state.busy || disposed) return;
            const text = attribute.call(element, 'style');
            if (text !== state.attribute) transaction(() => { clear(); apply(values.declarations(text || ''), true); }, false);
        }
        function remove(name) {
            sync(); name = values.property(name);
            if (name !== 'outline') return originalRemove.call(style, name);
            const previous = get(name);
            transaction(() => { for (const key of ['outline', ...values.parts]) originalRemove.call(style, key); });
            return previous;
        }
        function set(name, value, important = '') {
            sync(); name = values.property(name);
            if (!values.supported.has(name)) return originalSet.call(style, name, value, important);
            if (value === undefined) return;
            if (value === '' || value === null) { remove(name); return; }
            important = important == null ? '' : String(important).toLowerCase();
            if (important !== '' && important !== 'important') return;
            const parsed = values.parseProperty(name, value);
            if (parsed) transaction(() => apply([{ values:parsed, priority:important }], false));
        }
        function get(name) {
            sync(); name = values.property(name);
            if (name !== 'outline') return read(name);
            const tokens = values.parts.map(read);
            if (tokens.some(token => !token) || new Set(values.parts.map(priority)).size !== 1) return '';
            if (tokens.every(token => token === tokens[0]) && values.wide.has(tokens[0])) return tokens[0];
            if (tokens.some(token => values.wide.has(token))) return '';
            return `${tokens[2]} ${tokens[1]} ${tokens[0]}`;
        }
        function getPriority(name) {
            sync(); name = values.property(name);
            return name === 'outline' ? values.parts.every(key => priority(key) === 'important') ? 'important' : '' : priority(name);
        }
        const proxy = new Proxy(style, {
            get(target, key, receiver) {
                sync();
                const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
                if (descriptor && !descriptor.configurable && 'value' in descriptor && !descriptor.writable) return descriptor.value;
                if (state.expandos.has(key)) return Reflect.get(target, key, receiver);
                if (key === 'setProperty') return setProperty;
                if (key === 'removeProperty') return removeProperty;
                if (key === 'getPropertyPriority') return getPropertyPriority;
                if (key === 'getPropertyValue') {
                    const method = Reflect.get(target, key, target);
                    return method === originalGet ? getPropertyValue : method;
                }
                if (key === 'outline') return get('outline');
                return Reflect.get(target, key, receiver);
            },
            set(target, key, value, receiver) {
                sync();
                if (state.expandos.has(key)) return Reflect.set(target, key, value, receiver);
                if (key === 'cssText') {
                    transaction(() => {
                        originalText.set.call(style, value);
                        clear(); apply(values.declarations(value), true);
                    });
                    return true;
                }
                if (typeof key === 'string' && values.supported.has(values.property(key))) { set(key, value); return true; }
                return Reflect.set(target, key, value, receiver);
            },
            ownKeys(target) { sync(); return Reflect.ownKeys(target); },
            defineProperty(target, key, descriptor) {
                const result = Reflect.defineProperty(target, key, descriptor);
                if (result && typeof key === 'string' && values.supported.has(values.property(key))) state.expandos.add(key);
                return result;
            },
            deleteProperty(target, key) {
                const result = Reflect.deleteProperty(target, key);
                if (result) state.expandos.delete(key);
                return result;
            },
            getOwnPropertyDescriptor(target, key) {
                sync();
                const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
                if (descriptor?.configurable && 'value' in descriptor && typeof key === 'string' && values.supported.has(values.property(key))) {
                    return { ...descriptor, value:Reflect.get(proxy, key) };
                }
                return descriptor;
            },
            setPrototypeOf(target, prototype) {
                const seen = new Set();
                for (let next = prototype; next !== null; next = Reflect.getPrototypeOf(next)) {
                    if (next === proxy || seen.has(next)) return false;
                    seen.add(next);
                }
                return Reflect.setPrototypeOf(target, prototype);
            },
        });
        wrappers.set(style, proxy); wrappers.set(proxy, proxy);
        operations.set(proxy, { set, get, remove, priority:getPriority });
        sync();
        return proxy;
    }

    // Preserve the existing constructor identity and its installer's idempotent
    // return value. Explicit standalone declarations opt in via the controller.
    for (const constructor of [window.HTMLElement, window.SVGElement]) {
        const descriptor = Object.getOwnPropertyDescriptor(constructor.prototype, 'style');
        const get = function () { return wrap(descriptor.get.call(this), this); };
        const set = function (value) { get.call(this).cssText = value; };
        Object.defineProperty(constructor.prototype, 'style', { ...descriptor, get, set });
        styleDescriptors.push({ prototype:constructor.prototype, descriptor, get });
    }

    function computed(element, pseudoElement) {
        const declaration = originalComputed.call(window, element, pseudoElement);
        if (disposed || (pseudoElement !== undefined && pseudoElement !== null && pseudoElement !== '')) return declaration;
        const inline = element.style;
        function resolved(name) {
            const value = inline.getPropertyValue(name);
            if (palette[value]) return palette[value];
            if (name === 'outline-color' && (value === 'currentcolor' || value === 'initial' || value === 'unset')) return resolved('color');
            if (value === 'inherit' || (name === 'color' && ['currentcolor', 'unset'].includes(value))) {
                return element.parentElement ? computed(element.parentElement).getPropertyValue(name) : declaration.getPropertyValue(name);
            }
            if (value && !values.wide.has(value)) return getComputedOrUsedColor(value);
            const fallback = declaration.getPropertyValue(name);
            if (!value && !fallback && name === 'color' && element.parentElement) return computed(element.parentElement).color;
            return fallback;
        }
        // originalComputed may parse initial markup before our inline getter;
        // the declaration layer above restores accepted system keywords first.
        for (const name of ['color', 'outline-color']) {
            const value = resolved(name);
            if (value) declaration._setProperty(name, value, '');
        }
        for (const name of ['outline-width', 'outline-style']) {
            const value = inline.getPropertyValue(name);
            if (value) declaration._setProperty(name, value, '');
        }
        return wrap(declaration);
    }
    window.getComputedStyle = computed;
    const controller = {
        palette:Object.freeze({ ...palette }),
        createDeclaration: () => wrap(new Previous()),
        dispose() {
            if (disposed) return; disposed = true;
            if (window.getComputedStyle === computed) window.getComputedStyle = originalComputed;
            for (const { prototype, descriptor, get } of styleDescriptors) {
                if (Object.getOwnPropertyDescriptor(prototype, 'style').get === get) Object.defineProperty(prototype, 'style', descriptor);
            }
            if (window.close === close) window.close = originalClose;
            installed.delete(window);
        },
    };
    function close() { controller.dispose(); return originalClose.call(window); }
    window.close = close;
    installed.set(window, controller);
    return controller;
}
module.exports = { installSystemColors };
