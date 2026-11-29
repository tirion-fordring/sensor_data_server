'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('@babel/parser');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '..', 'temp_click.js'), 'utf8');
const installation = parser.parse(source).program.body.find(n => n.type === 'ExpressionStatement'
    && n.expression.type === 'CallExpression' && n.expression.callee.name === 'installYogaLayout');
const accent = 'rgb(0, 117, 255)', focus = 'rgb(0, 95, 204)';
function setup(t, html = '<!doctype html><html><body></body></html>') {
    const context = vm.createContext({ require, 占位符source:html });
    vm.runInContext(source.slice(0, installation.end).replaceAll('占位符href', 'https://colors.test/'), context);
    const window = vm.runInContext('domWindow', context);
    t.after(() => window.close());
    const element = window.document.createElement('div'); window.document.body.appendChild(element);
    return { window, element, context };
}

test('system color keywords stay in declarations and resolve in computed styles', t => {
    const { window, element } = setup(t);
    element.style.cssText = 'position:fixed;left:-99999px;color:AccentColor;outline:3px solid -webkit-focus-ring-color';
    assert.equal(element.style.color, 'accentcolor');
    assert.equal(element.style.outlineColor, '-webkit-focus-ring-color');
    assert.equal(element.style.outlineWidth, '3px');
    assert.equal(element.style.outlineStyle, 'solid');
    const computed = window.getComputedStyle(element);
    assert.equal(`${computed.color}|${computed.outlineColor}`, `${accent}|${focus}`);
    assert.equal(computed.getPropertyValue('color'), computed.color);
    assert.equal(computed.getPropertyValue('outline-color'), computed.outlineColor);
    assert(computed instanceof window.CSSStyleDeclaration);
});

test('direct assignment and setProperty share storage, aliases and invalid-value behavior', t => {
    const { window, element } = setup(t);
    const style = element.style;
    style.color = 'AcCeNtCoLoR'; style.setProperty('outline-color', '-webkit-focus-ring-color', 'IMPORTANT');
    assert.equal(style.getPropertyValue('color'), 'accentcolor');
    assert.equal(style['outline-color'], '-webkit-focus-ring-color');
    assert.equal(style.getPropertyPriority('outline-color'), 'important');
    style.color = 'not-a-color'; style.setProperty('outline-color', 'red', 'invalid');
    assert.equal(style.color, 'accentcolor'); assert.equal(style.outlineColor, '-webkit-focus-ring-color');
    assert.equal(window.getComputedStyle(element).color, accent);
    assert.equal(style.removeProperty('color'), 'accentcolor'); assert.equal(style.color, '');
    style.setProperty('outline-color', '', 'invalid'); assert.equal(style.outlineColor, '');
});

test('cssText honors declaration order and important while JavaScript replacement remains explicit', t => {
    const { element } = setup(t);
    element.style.cssText = 'color:AccentColor!important;color:red;outline:3px solid -webkit-focus-ring-color!important;outline-color:green';
    assert.equal(element.style.color, 'accentcolor'); assert.equal(element.style.outlineColor, '-webkit-focus-ring-color');
    element.style.setProperty('color', 'red'); assert.equal(element.style.color, 'red');
    assert.equal(element.style.getPropertyPriority('color'), '');
    element.style.cssText = 'color:AccentColor;color:bad-value;outline:3px solid -webkit-focus-ring-color;outline:bad-value';
    assert.equal(element.style.color, 'accentcolor'); assert.equal(element.style.outlineWidth, '3px');
    element.style.cssText = 'color:bad-value'; assert.equal(element.style.color, ''); assert.equal(element.style.outlineColor, '');
});

test('outline shorthand resets omitted longhands and supports ordinary colors too', t => {
    const { window, element } = setup(t);
    element.style.outline = 'red dashed 2px';
    assert.equal(element.style.outlineColor, 'red'); assert.equal(element.style.outlineWidth, '2px');
    element.style.outlineColor = '-webkit-focus-ring-color';
    assert.equal(window.getComputedStyle(element).outlineColor, focus);
    element.style.outline = 'none';
    assert.equal(element.style.outlineStyle, 'none'); assert.equal(element.style.outlineColor, 'currentcolor');
    element.style.color = 'AccentColor'; assert.equal(window.getComputedStyle(element).outlineColor, accent);
    element.style.removeProperty('outline');
    for (const key of ['outlineColor', 'outlineStyle', 'outlineWidth']) assert.equal(element.style[key], '');
});

test('style attributes and initial markup are repaired without rewriting the attribute on read', t => {
    const text = 'color:AccentColor;outline:3px solid -webkit-focus-ring-color';
    const { window, element } = setup(t, `<!doctype html><body><div id="initial" style="${text}"></div></body>`);
    const initial = window.document.getElementById('initial');
    assert.equal(window.getComputedStyle(initial).color, accent);
    assert.equal(initial.style.outlineColor, '-webkit-focus-ring-color');
    assert.equal(initial.getAttribute('style'), text);
    const saved = element.style;
    element.setAttribute('style', text);
    assert.equal(saved.color, 'accentcolor');
    assert.equal(window.getComputedStyle(element).outlineColor, focus);
    assert.equal(element.getAttribute('style'), text);
    element.setAttribute('style', 'color:red'); assert.equal(saved.color, 'red');
    element.removeAttribute('style'); assert.equal(saved.color, ''); assert.equal(saved.outlineColor, '');
});

test('HTML SVG and explicitly adapted declarations keep the existing CSS interface shape', t => {
    const { window, element } = setup(t);
    const svg = window.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    window.document.body.appendChild(svg);
    const standalone = require('./css-system-colors').installSystemColors(window).createDeclaration();
    for (const style of [element.style, svg.style, standalone]) {
        style.color = 'AccentColor';
        assert.equal(style.color, 'accentcolor');
        assert(style instanceof window.CSSStyleDeclaration);
        assert.equal(Object.getPrototypeOf(style), window.CSSStyleDeclaration.prototype);
        assert.equal(style.constructor, window.CSSStyleDeclaration);
        assert.equal(Object.getOwnPropertyDescriptor(style, 'color').value, 'accentcolor');
        assert.equal('color' in window.CSSStyleDeclaration.prototype, false);
        style.blockSize = '10px'; style.blockSize = 'invalid-value-test';
        assert.equal(style.blockSize, '10px');
    }
});

test('computed colors resolve inheritance and currentcolor from connected ancestors', t => {
    const { window, element } = setup(t);
    element.style.color = 'AccentColor';
    const child = window.document.createElement('div'); element.appendChild(child);
    child.style.outline = '3px solid currentcolor';
    assert.equal(window.getComputedStyle(child).color, accent);
    assert.equal(window.getComputedStyle(child).outlineColor, accent);
    child.style.color = 'red'; assert.equal(window.getComputedStyle(child).outlineColor, 'rgb(255, 0, 0)');
    child.style.color = 'inherit'; assert.equal(window.getComputedStyle(child).color, accent);
});

test('system-color installation is per-window and accepts a different palette', t => {
    const { installSystemColors } = require('./css-system-colors');
    const { installCSSStyleDeclarationCompatibility } = require('./css-style-declaration-compat');
    const { window } = setup(t);
    const raw = new JSDOM('<!doctype html><body></body>'); t.after(() => raw.window.close());
    installCSSStyleDeclarationCompatibility(raw.window);
    installSystemColors(raw.window, { accentColor:'rgb(1, 2, 3)', focusRingColor:'rgb(4, 5, 6)' });
    const el = raw.window.document.createElement('div'); raw.window.document.body.appendChild(el);
    el.style.cssText = 'color:AccentColor;outline:1px solid -webkit-focus-ring-color';
    assert.equal(raw.window.getComputedStyle(el).color, 'rgb(1, 2, 3)');
    assert.equal(raw.window.getComputedStyle(el).outlineColor, 'rgb(4, 5, 6)');
    assert.equal(installSystemColors(window), installSystemColors(window));
    const untouched = new JSDOM('<!doctype html><body></body>'); t.after(() => untouched.window.close());
    const style = untouched.window.document.createElement('div').style; style.color = 'AccentColor';
    assert.equal(style.color, '');
});

test('ordinary colors and unrelated geometry are not replaced by the palette', t => {
    const { window, element } = setup(t);
    element.style.cssText = 'color:#123456;outline:2px solid rgb(4,5,6);inline-size:145.2px;block-size:85.5px';
    const computed = window.getComputedStyle(element);
    assert.equal(computed.color, 'rgb(18, 52, 86)'); assert.equal(computed.outlineColor, 'rgb(4, 5, 6)');
    const rect = element.getBoundingClientRect(); assert.equal(rect.width, 145.1875); assert.equal(rect.height, 85.5);
});

test('declaration methods honor call receivers and outline shorthand priority', t => {
    const { window, element } = setup(t);
    const other = window.document.createElement('div').style;
    const style = element.style;
    style.setProperty.call(other, 'outline', '3px solid AccentColor', 'important');
    assert.equal(style.outlineColor, ''); assert.equal(other.outlineColor, 'accentcolor');
    assert.equal(style.getPropertyValue.call(other, 'outline-color'), 'accentcolor');
    assert.equal(other.getPropertyPriority('outline'), 'important');
    assert.equal(style.getPropertyPriority.call(other, 'outline'), 'important');
    assert.equal(style.removeProperty.call(other, 'outline-color'), 'accentcolor');
    assert.equal(other.outlineColor, '');
});

test('custom properties keep case-sensitive names through all declaration methods', t => {
    const { element } = setup(t); const style = element.style;
    style.setProperty('--Accent', 'red'); style.setProperty('--accent', 'blue');
    assert.equal(style.getPropertyValue('--Accent'), 'red'); assert.equal(style.getPropertyValue('--accent'), 'blue');
    assert.equal(style.removeProperty('--Accent'), 'red'); assert.equal(style.getPropertyValue('--accent'), 'blue');
    style.cssText = '--Accent:red;--accent:blue;color:AccentColor';
    assert.equal(style.getPropertyValue('--Accent'), 'red'); assert.equal(style.getPropertyValue('--accent'), 'blue');
});

test('a shorthand with mixed CSS-wide longhand values serializes as empty', t => {
    const { element } = setup(t);
    element.style.outline = '3px solid red'; element.style.outlineColor = 'inherit';
    assert.equal(element.style.outline, '');
    element.style.outline = 'inherit'; assert.equal(element.style.outline, 'inherit');
    element.style.setProperty('outline', '3px solid red', 'important');
    element.style.setProperty('outline-color', 'inherit', 'important');
    assert.equal(element.style.outline, '');
    assert.equal(element.style.getPropertyPriority('outline'), 'important');
});

test('custom accessors and explicit color expandos keep normal Proxy receiver semantics', t => {
    const { window, element } = setup(t); const style = element.style;
    let setterReceiver;
    Object.setPrototypeOf(style, Object.create(window.CSSStyleDeclaration.prototype, {
        example: { get() { return this; }, set() { setterReceiver = this; } },
    }));
    assert.equal(style.example, style); style.example = 1; assert.equal(setterReceiver, style);
    Object.defineProperty(style, 'color', { value:'custom', writable:true, configurable:true });
    style.color = 'blue'; assert.equal(style.color, 'blue');
    assert.equal(style.getPropertyValue('color'), '');
    delete style.color; style.color = 'AccentColor'; assert.equal(style.color, 'accentcolor');
});

test('enumeration synchronizes saved declaration references before returning numeric keys', t => {
    const { element } = setup(t); const style = element.style;
    element.setAttribute('style', 'color:AccentColor');
    assert.deepEqual(Object.keys(style).filter(key => /^\d+$/.test(key)), ['0']);
    assert.equal(style[0], 'color'); assert.equal(style.length, 1);
});
