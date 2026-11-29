'use strict';

const installed = new WeakMap();
const interfaceAttributes = new Set(['cssText', 'length', 'parentRule']);
const { isLogicalSizeProperty, validLogicalSize, filterInvalidLogicalSizes } = require('./css-logical-size-values');

/**
 * Expose existing CSS attributes on declaration instances instead of their
 * interface prototype. Reject invalid block-size/inline-size declarations;
 * other parsing, storage and layout remain jsdom's. Never mutate the shared dependency.
 * Scope: inline HTML/SVG styles, getComputedStyle and explicit declarations;
 * stylesheet-rule objects from jsdom's separate CSSOM library are not adapted.
 */
function installCSSStyleDeclarationCompatibility(window) {
    if (installed.has(window)) return installed.get(window);

    const Original = window.CSSStyleDeclaration;
    const descriptors = Object.getOwnPropertyDescriptors(Original.prototype);
    const originalSet = descriptors.setProperty.value;
    const originalStore = descriptors._setProperty.value;
    const originalText = descriptors.cssText.set;
    const guardedSet = function (name, value, priority) {
        if (!validLogicalSize(name, value)) return;
        if (isLogicalSizeProperty(name) && value !== '' && value !== null && value !== undefined) {
            priority = priority == null ? '' : String(priority).toLowerCase();
            if (priority !== '' && priority !== 'important') return;
        }
        return originalSet.call(this, name, value, priority);
    };
    const guardedStore = function (name, value, priority) {
        if (!validLogicalSize(name, value)) return;
        return originalStore.call(this, name, value, priority);
    };
    const guardedText = function (value) {
        return originalText.call(this, filterInvalidLogicalSizes(value));
    };
    descriptors.setProperty = { ...descriptors.setProperty, value:guardedSet };
    descriptors._setProperty = { ...descriptors._setProperty, value:guardedStore };
    descriptors.cssText = { ...descriptors.cssText, set:guardedText };
    // Backing instances also receive guards: setAttribute and generated DOM
    // setters access them directly, without going through the public proxy.
    const backingPrototype = Object.create(Original.prototype, {
        setProperty: descriptors.setProperty,
        _setProperty: descriptors._setProperty,
        cssText: descriptors.cssText,
    });
    const attributes = new Set();
    for (const key of Reflect.ownKeys(descriptors)) {
        const descriptor = descriptors[key];
        if (typeof key === 'string' && !interfaceAttributes.has(key)
            && typeof descriptor.get === 'function' && typeof descriptor.set === 'function') {
            attributes.add(key);
            delete descriptors[key];
        }
    }

    const instances = new WeakMap();
    function CSSStyleDeclaration(onChangeCallback) {
        if (!new.target) return Reflect.apply(Original, this, arguments);
        return adapt(new Original(onChangeCallback), Object.getPrototypeOf(this));
    }
    descriptors.constructor = { ...descriptors.constructor, value:CSSStyleDeclaration };
    CSSStyleDeclaration.prototype = Object.create(Object.getPrototypeOf(Original.prototype), descriptors);

    function adapt(style, initialPrototype = CSSStyleDeclaration.prototype, initialText) {
        if (instances.has(style)) return instances.get(style);
        Object.setPrototypeOf(style, backingPrototype);
        const text = initialText === undefined ? style.cssText : initialText;
        const filtered = filterInvalidLogicalSizes(text);
        if (filtered !== text) {
            // A style read must not rewrite the original attribute text.
            const onChange = style._onChange;
            style._onChange = () => {};
            try { originalText.call(style, filtered); }
            finally { style._onChange = onChange; }
        }
        let prototype = initialPrototype;
        const proxy = new Proxy(style, {
            getPrototypeOf() { return prototype; },
            setPrototypeOf(target, value) {
                const seen = new Set();
                for (let next = value; next !== null; next = Reflect.getPrototypeOf(next)) {
                    if (next === proxy || seen.has(next)) return false;
                    seen.add(next);
                }
                prototype = value;
                return true;
            },
            get(target, key, receiver) {
                if (Object.prototype.hasOwnProperty.call(target, key) || attributes.has(key)) {
                    return Reflect.get(target, key, receiver);
                }
                return prototype === null ? undefined : Reflect.get(prototype, key, receiver);
            },
            set(target, key, value, receiver) {
                // Use the real accessor/storage path, rather than storing a
                // disconnected copy of a CSS value on the wrapper.
                if (Object.prototype.hasOwnProperty.call(target, key) || attributes.has(key)) {
                    return Reflect.set(target, key, value, receiver);
                }
                if (prototype !== null) return Reflect.set(prototype, key, value, receiver);
                return Reflect.defineProperty(receiver, key, {
                    value, writable:true, enumerable:true, configurable:true,
                });
            },
            has(target, key) {
                return Object.prototype.hasOwnProperty.call(target, key) || attributes.has(key)
                    || (prototype !== null && Reflect.has(prototype, key));
            },
            ownKeys(target) {
                return [...new Set([...Reflect.ownKeys(target), ...attributes])];
            },
            getOwnPropertyDescriptor(target, key) {
                const own = Reflect.getOwnPropertyDescriptor(target, key);
                if (own) return own;
                if (attributes.has(key)) {
                    return { value:Reflect.get(target, key, proxy), writable:true, enumerable:true, configurable:true };
                }
                return undefined;
            },
            defineProperty(target, key, descriptor) {
                // Explicit expandos remain real properties, including their
                // non-configurable descriptors and JavaScript invariants.
                return Reflect.defineProperty(target, key, descriptor);
            },
            deleteProperty(target, key) {
                // Removing a virtual named CSS property is a no-op. Clearing
                // its declaration remains the job of removeProperty/cssText.
                return Reflect.deleteProperty(target, key);
            },
            preventExtensions() {
                // Named properties stay virtual; rejecting this operation
                // avoids inconsistent ownKeys/prototype proxy invariants.
                return false;
            },
        });
        instances.set(style, proxy);
        instances.set(proxy, proxy);
        return proxy;
    }

    const inlinePreparers = [];
    for (const constructor of [window.HTMLElement, window.SVGElement]) {
        const descriptor = Object.getOwnPropertyDescriptor(constructor.prototype, 'style');
        const prepare = element => adapt(descriptor.get.call(element), CSSStyleDeclaration.prototype,
            window.Element.prototype.getAttribute.call(element, 'style') || '');
        inlinePreparers.push([constructor, prepare]);
        Object.defineProperty(constructor.prototype, 'style', {
            ...descriptor,
            get() { return prepare(this); },
            set(value) { prepare(this); return descriptor.set.call(this, value); },
        });
    }
    const getComputedStyle = window.getComputedStyle;
    window.getComputedStyle = function (element, pseudoElement) {
        for (const [constructor, prepare] of inlinePreparers) {
            if (element instanceof constructor) { prepare(element); break; }
        }
        return adapt(getComputedStyle.call(window, element, pseudoElement));
    };
    window.CSSStyleDeclaration = CSSStyleDeclaration;
    installed.set(window, CSSStyleDeclaration);
    return CSSStyleDeclaration;
}

module.exports = { installCSSStyleDeclarationCompatibility };
