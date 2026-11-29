'use strict';
// Deliberately plain assert: this suite also runs on Node 17, before node:test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const modulePath = path.join(__dirname, 'math-compatibility.js');
assert.ok(fs.existsSync(modulePath), 'Math compatibility implementation must exist');
const { installMathCompatibility, installJSDOMMathCompatibility } = require(modulePath);
const NAMES = 'abs acos acosh asin asinh atan atanh atan2 ceil cbrt expm1 clz32 cos cosh exp floor f16round fround hypot imul log log1p log2 log10 max min pow random round sign sin sinh sqrt sumPrecise tan tanh trunc E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2'.split(' ');
let assertions = 1, groups = 0;
function eq(a,b,m) { assertions++; assert.equal(a,b,m); }
function ok(a,m) { assertions++; assert.ok(a,m); }
function throws(fn, type) { assertions++; assert.throws(fn,type); }
function group(name, fn) { fn(); groups++; console.log('PASS '+name); }
function makeRealm() { return vm.runInNewContext('globalThis'); }
function checkMath(realm) {
  const m = realm.Math;
  eq(m.atanh(0.5), 0.5493061443340549);
  eq(m.expm1(1e-10), 1.00000000005e-10);
  eq(m.tanh(0.7), 0.6043677771171635);
  eq(m.tanh(0.8), 0.664036770267849);
  assertions++; assert.deepEqual(Object.getOwnPropertyNames(m), NAMES);
}
group('realm facade, names/order, descriptors, symbols, isolation and idempotence', () => {
  const r=makeRealm(), other=makeRealm(), original=r.Math, expm1=original.expm1, sin=original.sin; let m=original;
  const originalHalf=original.f16round, otherHalf=other.Math.f16round;
  const sym=Symbol('retain'); Object.defineProperty(m,sym,{value:123});
  const tag=Object.getOwnPropertyDescriptor(m,Symbol.toStringTag);
  installMathCompatibility(r); m=r.Math; checkMath(r); ok(m!==original); eq(original.f16round,originalHalf); eq(m.expm1,expm1); eq(m.sin,sin); eq(m[sym],123);
  assertions++; assert.deepEqual(Object.getOwnPropertyDescriptor(m,Symbol.toStringTag),tag);
  for(const name of ['atanh','tanh','f16round','sumPrecise']) {
    const d=Object.getOwnPropertyDescriptor(m,name); ok(d.writable&&d.configurable&&!d.enumerable);
    eq(d.value.name,name); eq(d.value.length,1); eq(Object.getPrototypeOf(d.value),r.Function.prototype);
    throws(()=>Reflect.construct(d.value,[0]),TypeError);
    ok(!r.Function.prototype.toString.call(d.value).includes('[native code]'));
  }
  const f=m.tanh; installMathCompatibility(r); eq(m.tanh,f); eq(other.Math.f16round,otherHalf);
  const custom=makeRealm(); custom.Math.extra=42; const get=()=>99; Object.defineProperty(custom.Math,'accessor',{get,configurable:false});
  installMathCompatibility(custom); eq(custom.Math.extra,42); eq(Object.getOwnPropertyDescriptor(custom.Math,'accessor').get,get);
  eq(Object.getOwnPropertyDescriptor(custom.Math,'accessor').configurable,false);
});
group('ToNumber, signed zeros, domains and exceptional values', () => {
  const r=makeRealm(); installMathCompatibility(r); const m=r.Math;
  for(const name of ['atanh','tanh','f16round']) {
    ok(Object.is(m[name](-0),-0)); eq(m[name](0),0); ok(Number.isNaN(m[name](NaN)));
    eq(m[name]('0.5'),m[name](0.5)); eq(m[name]({valueOf(){return 0.5;}}),m[name](0.5));
    throws(()=>m[name](1n),r.TypeError); throws(()=>m[name](Object(1n)),r.TypeError); throws(()=>m[name](Symbol()),r.TypeError);
  }
  eq(m.atanh(1),Infinity); eq(m.atanh(-1),-Infinity);
  for(const x of [1.1,-1.1,Infinity,-Infinity]) ok(Number.isNaN(m.atanh(x)));
  eq(m.tanh(Infinity),1); eq(m.tanh(-Infinity),-1); eq(m.tanh(1000),1);
  eq(m.atanh(Number.MIN_VALUE),Number.MIN_VALUE); eq(m.tanh(Number.MIN_VALUE),Number.MIN_VALUE);
  eq(m.tanh(-0.7),-m.tanh(0.7)); eq(m.atanh(-0.5),-m.atanh(0.5));
});
function half(bits) {
  const sign=(bits&0x8000)?-1:1,e=(bits>>>10)&31,f=bits&1023;
  return sign*(e===0 ? f*2**-24 : e===31 ? (f?NaN:Infinity) : (1024+f)*2**(e-25));
}
group('f16round exhaustive finite values and adjacent midpoint ties', () => {
  const r=makeRealm(); installMathCompatibility(r); const f=r.Math.f16round;
  for(let bits=0;bits<0x10000;bits++) if(((bits>>>10)&31)!==31) ok(Object.is(f(half(bits)),half(bits)));
  for(let bits=0;bits<0x7bff;bits++) {
    const low=half(bits), high=half(bits+1),mid=(low+high)/2,expected=bits%2?high:low;
    eq(f(mid),expected); ok(Object.is(f(-mid),-expected));
  }
  eq(f(65519.99999999999),65504); eq(f(65520),Infinity); eq(f(-65520),-Infinity);
  ok(Object.is(f(-(2**-25)),-0)); eq(f(2**-25),0); eq(f(2**-25+2**-77),2**-24);
  eq(f(1+2**-11+2**-52),1+2**-10); eq(f(1+2**-11-2**-53),1);
});
group('sumPrecise exact sum, cancellation, infinity, NaN and zero rules', () => {
  const r=makeRealm(); installMathCompatibility(r); const s=r.Math.sumPrecise;
  ok(Object.is(s([]),-0)); ok(Object.is(s([-0,-0]),-0)); ok(Object.is(s([-0,0]),0)); ok(Object.is(s([1,-1]),0));
  eq(s([1e16,1,-1e16]),1); eq(s([Number.MAX_VALUE,Number.MAX_VALUE,-Number.MAX_VALUE]),Number.MAX_VALUE);
  eq(s([Number.MAX_VALUE,Number.MAX_VALUE]),Infinity); eq(s([Number.MIN_VALUE,Number.MIN_VALUE]),2*Number.MIN_VALUE);
  eq(s([1,2**-53]),1); eq(s([1,2**-53,Number.MIN_VALUE]),1+2**-52);
  eq(s([-1,-(2**-53),-Number.MIN_VALUE]),-1-2**-52);
  eq(s([Infinity,1]),Infinity); eq(s([-Infinity,-1]),-Infinity); ok(Number.isNaN(s([Infinity,-Infinity]))); ok(Number.isNaN(s([NaN,1])));
  for(const v of [null,undefined,42,{},'12']) throws(()=>s(v),r.TypeError);
  for(const v of ['1',1n,{},undefined]) throws(()=>s([v]),r.TypeError);
  let closed=0; const iterable={*[Symbol.iterator](){try{yield NaN;yield 'x';}finally{closed++;}}};
  throws(()=>s(iterable),r.TypeError); eq(closed,1);
  let steps=0; eq(s({*[Symbol.iterator](){steps++;yield Infinity;steps++;yield 1;}}),Infinity); eq(steps,2);
  const original=new Error('value getter'); let returnCalls=0;
  const broken={ [Symbol.iterator](){return {next(){return {done:false,get value(){throw original;}}},return(){returnCalls++;return {};}}} };
  throws(()=>s(broken),e=>e===original); eq(returnCalls,0);
  const bad={ [Symbol.iterator](){return {next(){return {done:false,value:'x'}},return(){returnCalls++;throw Error('close');}}} };
  throws(()=>s(bad),r.TypeError); eq(returnCalls,1);
  const revoked=Proxy.revocable({},{}); revoked.revoke(); throws(()=>s(revoked.proxy),r.TypeError);
  const revokedNext=Proxy.revocable(function(){},{});revokedNext.revoke();
  throws(()=>s({[Symbol.iterator](){return {next:revokedNext.proxy};}}),r.TypeError);
});
group('jsdom early installation, all frame access paths, reload and unrelated instances', () => {
  const windowModule=require('jsdom/lib/jsdom/browser/Window.js'), original=windowModule.createWindow;
  const raw=new JSDOM('<iframe></iframe>',{runScripts:'outside-only'});
  const rawHalf=raw.window.Math.f16round, rawFrameHalf=raw.window.frames[0].Math.f16round;
  const nativeHalf=makeRealm().Math.f16round;
  const dom=new JSDOM('<iframe id="initial"></iframe>',{runScripts:'outside-only',beforeParse:installJSDOMMathCompatibility});
  try {
    checkMath(dom.window); checkMath(dom.window.frames[0]);
    const frame=dom.window.document.createElement('iframe'); dom.window.document.body.appendChild(frame);
    checkMath(dom.window.frames[1]); checkMath(frame.contentDocument.defaultView); checkMath(frame.contentWindow);
    const child=frame.contentWindow; child.document.body.innerHTML='<iframe></iframe>'; checkMath(child.frames[0]);
    frame.src='about:blank'; ok(frame.contentWindow!==child); checkMath(dom.window.frames[1]);
    frame.remove(); dom.window.document.body.appendChild(frame); checkMath(dom.window.frames[1]);
    eq(raw.window.Math.f16round,rawHalf); eq(raw.window.frames[0].Math.f16round,rawFrameHalf);
    const raw2=new JSDOM('<iframe></iframe>',{runScripts:'outside-only'}); eq(typeof raw2.window.frames[0].Math.f16round,typeof nativeHalf);
    eq(Object.getOwnPropertyNames(raw2.window.frames[0].Math).length,Object.getOwnPropertyNames(makeRealm().Math).length); raw2.window.close();
  } finally {dom.window.close(); raw.window.close();}
  eq(windowModule.createWindow,original);
});
group('shared resource loader isolation and independent root cleanup', () => {
  const {ResourceLoader}=require('jsdom');
  const loader=new ResourceLoader(), module=require('jsdom/lib/jsdom/browser/Window.js'), original=module.createWindow;
  const create=compat=>new JSDOM('<iframe></iframe>',{resources:loader,runScripts:'outside-only',...(compat?{beforeParse:installJSDOMMathCompatibility}:{})});
  const first=create(true), second=create(true), raw=create(false);
  try {
    const rawHalf=raw.window.frames[0].Math.f16round;
    checkMath(first.window.frames[0]);checkMath(second.window.frames[0]);
    installJSDOMMathCompatibility(first.window);first.window.close();
    ok(module.createWindow!==original);
    const frame=second.window.document.createElement('iframe');second.window.document.body.appendChild(frame);checkMath(second.window.frames[1]);
    const untouched=raw.window.document.createElement('iframe');raw.window.document.body.appendChild(untouched);
    eq(typeof untouched.contentWindow.Math.f16round,typeof rawHalf);
    if(rawHalf) ok(untouched.contentWindow.Function.prototype.toString.call(untouched.contentWindow.Math.f16round).includes('[native code]'));
    second.window.close();eq(module.createWindow,original);
  }finally{first.window.close();second.window.close();raw.window.close();}
});
group('cross-origin frame families, repeated new origins, reload and offline isolation', () => {
  const NoOpResourceLoader=require('jsdom/lib/jsdom/browser/resources/no-op-resource-loader.js');
  const loader=new NoOpResourceLoader(), module=require('jsdom/lib/jsdom/browser/Window.js'), original=module.createWindow;
  const markup='<iframe src="https://other.invalid/"></iframe>';
  const options={url:'https://root.invalid/',runScripts:'outside-only',resources:loader};
  const dom=new JSDOM(markup,{...options,beforeParse:installJSDOMMathCompatibility});
  const raw=new JSDOM(markup,options);
  try {
    const first=dom.window.frames[0];checkMath(first);
    ok(first._commonForOrigin!==dom.window._commonForOrigin,'cross-origin child owns a fresh origin map');
    first.document.write('<iframe src="https://second.invalid/"></iframe>');
    const second=first.frames[0];checkMath(second);
    ok(second._commonForOrigin!==first._commonForOrigin);
    second.document.write('<iframe src="https://third.invalid/"></iframe>');
    const third=second.frames[0];checkMath(third);
    third.document.write('<iframe></iframe>');checkMath(third.frames[0]);
    checkMath(third.document.querySelector('iframe').contentDocument.defaultView);
    dom.window.document.querySelector('iframe').src='https://reloaded.invalid/';
    const reloaded=dom.window.frames[0];ok(reloaded!==first);checkMath(reloaded);
    reloaded.document.write('<iframe src="https://new-child.invalid/"></iframe>');checkMath(reloaded.frames[0]);
    reloaded.frames[0].document.write('<iframe></iframe>');checkMath(reloaded.frames[0].frames[0]);
    // Same explicit loader and same origin strings still do not join the family.
    const rawNames=Object.getOwnPropertyNames(raw.window.Math);
    raw.window.frames[0].document.write('<iframe src="https://second.invalid/"></iframe>');
    assertions++;assert.deepEqual(Object.getOwnPropertyNames(raw.window.frames[0].frames[0].Math),rawNames);
    raw.window.frames[0].frames[0].document.write('<iframe></iframe>');
    assertions++;assert.deepEqual(Object.getOwnPropertyNames(raw.window.frames[0].frames[0].frames[0].Math),rawNames);
  }finally{dom.window.close();raw.window.close();}
  eq(module.createWindow,original);
});
group('late installation adopts pre-existing cross-origin descendant maps', () => {
  const module=require('jsdom/lib/jsdom/browser/Window.js'), original=module.createWindow;
  const dom=new JSDOM('<iframe src="https://first.invalid/"></iframe>',{url:'https://root.invalid/',runScripts:'outside-only'});
  try {
    const first=dom.window.frames[0];first.document.write('<iframe src="https://second.invalid/"></iframe>');
    const second=first.frames[0];second.document.write('<iframe></iframe>');
    installJSDOMMathCompatibility(dom.window);
    checkMath(first);checkMath(second);checkMath(second.frames[0]);
    const nested=second.document.createElement('iframe');nested.src='https://third.invalid/';second.document.body.appendChild(nested);
    checkMath(second.frames[1]);nested.contentWindow.document.write('<iframe></iframe>');checkMath(nested.contentWindow.frames[0]);
    first.document.querySelector('iframe').src='https://reloaded.invalid/';
    const reloaded=first.frames[0];checkMath(reloaded);reloaded.document.write('<iframe></iframe>');checkMath(reloaded.frames[0]);
  }finally{dom.window.close();}
  eq(module.createWindow,original);
});
group('retained external createWindow wrappers survive hook generations', () => {
  const module=require('jsdom/lib/jsdom/browser/Window.js'), original=module.createWindow;
  let first,second,secondRoot;
  try {
    first=new JSDOM('',{runScripts:'outside-only',beforeParse:installJSDOMMathCompatibility});
    const retained=module.createWindow;
    const external=function createWindow(){return Reflect.apply(retained,this,arguments);};
    module.createWindow=external;first.window.close();eq(module.createWindow,external);
    second=new JSDOM('<iframe></iframe>',{runScripts:'outside-only',beforeParse(window){secondRoot=window;installJSDOMMathCompatibility(window);}});
    checkMath(second.window.frames[0]);
    second.window.frames[0].document.body.innerHTML='<iframe></iframe>';checkMath(second.window.frames[0].frames[0]);
    second.window.close();eq(module.createWindow,external);
  }finally{
    if(first)first.window.close();if(secondRoot)secondRoot.close();module.createWindow=original;
  }
});
group('actual temp_click prefix and existing contentWindow hook coexist', () => {
  const source=fs.readFileSync(path.join(__dirname,'../temp_click.js'),'utf8');
  const ast=require('@babel/parser').parse(source);
  const stop=ast.program.body.find(n=>n.type==='ExpressionStatement'&&n.expression.type==='CallExpression'&&n.expression.callee.name==='installYogaLayout');
  const c=vm.createContext({require,占位符source:'<!doctype html><body><iframe></iframe></body>'});
  vm.runInContext(source.slice(0,stop.end).replaceAll('占位符href','https://offline.invalid/'),c,{timeout:5000});
  const w=vm.runInContext('domWindow',c);
  try {
    checkMath(vm.runInContext('globalThis',c)); checkMath(w); checkMath(w.frames[0]);
    w.chrome={app:{isInstalled:false}};
    vm.runInContext('var window=domWindow;',c);
    const from=source.indexOf('const iframeProto = domWindow.HTMLIFrameElement.prototype;');
    const until=source.indexOf('frames = watch(frames, "frames");',from);
    ok(from>0&&until>from); vm.runInContext(source.slice(from,until),c,{timeout:5000});
    const f=w.document.createElement('iframe');w.document.body.appendChild(f);checkMath(w.frames[1]);
    checkMath(f.contentDocument.defaultView);checkMath(f.contentWindow);eq(f.contentWindow.chrome.app,w.chrome.app);
    eq(f.contentWindow.navigator.hardwareConcurrency,w.navigator.hardwareConcurrency);
  }finally{w.close();}
});
const fixture=path.join(__dirname,'fixtures/math-high-precision.json');
group('independent high-precision oracle', () => {
  const data=JSON.parse(fs.readFileSync(fixture,'utf8')); const r=makeRealm();installMathCompatibility(r);
  const rows=Array.isArray(data)?data:data.cases;
  ok(Array.isArray(rows),'fixture cases'); eq(rows.length,1976); eq(data.sums.length,130);
  const fromBits = bits => Buffer.from(bits,'hex').readDoubleBE();
  const toBits = value => {const b=Buffer.alloc(8);b.writeDoubleBE(value);return b.toString('hex');};
  for(const row of rows) eq(toBits(r.Math[row.method](fromBits(row.inputBits))),row.expectedBits,JSON.stringify(row));
  for(const row of data.sums) eq(toBits(r.Math.sumPrecise(row.inputBits.map(fromBits))),row.expectedBits,JSON.stringify(row));
});
console.log(JSON.stringify({runtime:process.version,groups,assertions}));
