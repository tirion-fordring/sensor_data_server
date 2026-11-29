'use strict';
const numeric = require('./math-numeric');
const installed = new WeakSet();
const names = 'abs acos acosh asin asinh atan atanh atan2 ceil cbrt expm1 clz32 cos cosh exp floor f16round fround hypot imul log log1p log2 log10 max min pow random round sign sin sinh sqrt sumPrecise tan tanh trunc E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2'.split(' ');
function installMathCompatibility(realm) {
  const math = realm.Math;
  if (installed.has(math)) return math;
  // Method definitions are nonconstructible and belong to the target realm.
  // Unary + supplies native ToNumber semantics, including BigInt rejection.
  const methods = realm.Function('numeric', `return {
    atanh(value) { return numeric.atanh(+value); },
    tanh(value) { return numeric.tanh(+value); },
    f16round(value) { return numeric.f16round(+value); },
    sumPrecise(items) {
      if (items == null) throw new TypeError('Math.sumPrecise requires an iterable');
      const method = items[Symbol.iterator];
      if (typeof method !== 'function') throw new TypeError('Math.sumPrecise requires an iterable');
      const iterator = Reflect.apply(method, items, []);
      if (Object(iterator) !== iterator) throw new TypeError('Iterator must be an object');
      const next = iterator.next;
      if (typeof next !== 'function') throw new TypeError('Iterator next must be callable');
      function closeAndThrow(error) {
        // IteratorClose preserves an already throwing completion, including
        // when return's getter/call itself throws or returns a primitive.
        try {
          const close = iterator.return;
          if (close != null) Reflect.apply(close, iterator, []);
        } catch (_) {}
        throw error;
      }
      const accumulator = numeric.createSumAccumulator();
      let count = 0;
      for (;;) {
        const step = Reflect.apply(next, iterator, []);
        if (Object(step) !== step) throw new TypeError('Iterator result must be an object');
        if (step.done) break;
        const value = step.value;
        if (count === 9007199254740991) closeAndThrow(new RangeError('Too many items'));
        count++;
        if (typeof value !== 'number') closeAndThrow(new TypeError('Math.sumPrecise accepts only Number values'));
        accumulator.add(value);
      }
      return accumulator.finish();
    }
  };`)(numeric);
  const descriptors = Object.getOwnPropertyDescriptors(math);
  // Native Math constants are nonconfigurable: an in-place reorder would
  // strand them before the reinserted methods. Build a realm-native facade
  // once, before application scripts capture Math; never patch reflection.
  const facade = realm.Object.create(realm.Object.getPrototypeOf(math));
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(methods, name)) {
      Object.defineProperty(facade, name, { value: methods[name], writable: true, configurable: true, enumerable: false });
    } else if (descriptors[name]) Object.defineProperty(facade, name, descriptors[name]);
  }
  // Preserve extensions, accessors and symbol descriptors without invoking them.
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !names.includes(key)) Object.defineProperty(facade, key, descriptors[key]);
  }
  const globalDescriptor = Object.getOwnPropertyDescriptor(realm, 'Math');
  Object.defineProperty(realm, 'Math', { ...globalDescriptor, value: facade });
  installed.add(facade);
  return facade;
}
// jsdom's frame implementation calls Window.createWindow directly, including
// for frames[index]. A contentWindow getter alone is therefore insufficient.
// Scope the creation interception to opted-in document families and restore the
// original hook when the last opted-in root closes. Unrelated JSDOMs are untouched.
const frameScopes = new Set();
let windowModule, hookState;
function installJSDOMMathCompatibility(realm) {
  installMathCompatibility(realm);
  for (const scope of frameScopes) if (scope.root === realm) return realm.Math;
  windowModule = windowModule || require('jsdom/lib/jsdom/browser/Window.js');
  if (!hookState) {
    // This predecessor belongs to this hook generation. External wrappers may
    // retain an older hook after cleanup; a mutable module-level predecessor
    // would make that retained hook recurse into a later generation.
    const previousCreateWindow = windowModule.createWindow;
    const createWindowHook = function createWindow(options) {
      const child = Reflect.apply(previousCreateWindow, this, arguments);
      for (const scope of frameScopes) {
        if (options.resourceLoader === scope.loader && scope.origins.has(options.commonForOrigin)) {
          // jsdom forks this map when a previously unseen origin is loaded.
          // Adopt that map as well, so its later descendants stay in the family.
          scope.origins.add(child._commonForOrigin);
          installMathCompatibility(child._globalProxy); break;
        }
      }
      return child;
    };
    hookState = { previousCreateWindow, createWindowHook };
    windowModule.createWindow = createWindowHook;
  }
  const scope = { root: realm, loader: realm._resourceLoader, origins: new WeakSet([realm._commonForOrigin]) };
  frameScopes.add(scope);
  const close = realm.close;
  realm.close = function closeMathCompatibleWindow() {
    try { return Reflect.apply(close, this, arguments); }
    finally {
      frameScopes.delete(scope);
      if (frameScopes.size === 0 && hookState) {
        if (windowModule.createWindow === hookState.createWindowHook) windowModule.createWindow = hookState.previousCreateWindow;
        hookState = undefined;
      }
    }
  };
  function visit(window) {
    // Late installation must also adopt maps already forked by existing frames.
    scope.origins.add(window._commonForOrigin);
    for (let i = 0; i < window.frames.length; i++) { installMathCompatibility(window.frames[i]); visit(window.frames[i]); }
  }
  visit(realm);
  return realm.Math;
}
module.exports = { installMathCompatibility, installJSDOMMathCompatibility };
