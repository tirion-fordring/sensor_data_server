'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('@babel/parser');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'temp_click.js'), 'utf8');
const body = parser.parse(source, { sourceType: 'script' }).program.body;
const documentInit = body.find(node => node.type === 'VariableDeclaration'
    && node.declarations.some(declaration => declaration.id.name === 'domDocument'));
const assignment = name => body.find(node => node.type === 'ExpressionStatement'
    && node.expression.type === 'AssignmentExpression'
    && node.expression.left.name === name);
assert(documentInit, 'the template initializes its jsdom document');

// Run only the actual DOM initialization and API bindings with inert local HTML.
// Do not execute widgets, event replay, the sensor SDK or network requests.
function setup(t) {
    const context = vm.createContext({
        require,
        占位符source: '<!doctype html><html><body></body></html>',
    });
    vm.runInContext(source.slice(0, documentInit.end)
        .replaceAll('占位符href', 'https://cssom.test/'), context);
    const domWindow = vm.runInContext('domWindow', context);
    t.after(() => domWindow.close());
    for (const name of ['getComputedStyle', 'window']) {
        const statement = assignment(name);
        assert(statement, `${name} is bound in the actual template`);
        vm.runInContext(source.slice(statement.start, statement.end), context);
    }
    return { context, domWindow };
}

test('exports the jsdom CSSStyleDeclaration constructor on both global and window', t => {
    const { context, domWindow } = setup(t);
    assert.equal(typeof context.CSSStyleDeclaration, 'function');
    assert.equal(context.CSSStyleDeclaration, domWindow.CSSStyleDeclaration);
    assert.equal(context.window.CSSStyleDeclaration, domWindow.CSSStyleDeclaration);
    assert.equal(context.Node, domWindow.Node);
});

test('inline styles use the exported constructor and retain CSSOM behavior', t => {
    const { context, domWindow } = setup(t);
    assert.equal(typeof context.CSSStyleDeclaration, 'function');
    const style = domWindow.document.createElement('div').style;
    assert(style instanceof context.CSSStyleDeclaration);
    assert.equal('blockSize' in context.CSSStyleDeclaration.prototype, false);
    assert.equal(Object.getOwnPropertyDescriptor(context.CSSStyleDeclaration.prototype, 'blockSize'), undefined);
    const descriptor = Object.getOwnPropertyDescriptor(style, 'blockSize');
    assert.deepEqual(descriptor, { value:'', writable:true, enumerable:true, configurable:true });
    style.blockSize = '100px';
    assert.equal(style.getPropertyValue('block-size'), '100px');
    style.setProperty('color', 'red');
    assert.equal(style.color, 'red');
    assert.equal(style.removeProperty('color'), 'red');
    assert.equal(style.getPropertyValue('color'), '');
});

test('computed styles use the same constructor as inline styles', t => {
    const { context, domWindow } = setup(t);
    assert.equal(typeof context.CSSStyleDeclaration, 'function');
    const element = domWindow.document.createElement('div');
    element.style.color = 'rgb(10, 20, 30)';
    domWindow.document.body.appendChild(element);
    const computed = context.getComputedStyle(element);
    assert(computed instanceof context.CSSStyleDeclaration);
    assert.equal(computed.color, 'rgb(10, 20, 30)');
});

test('existing CSS attributes are own properties while interface methods stay on the prototype', t => {
    const { context, domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    for (const key of ['blockSize', 'block-size', 'inlineSize', 'inline-size', 'color']) {
        assert.equal(key in context.CSSStyleDeclaration.prototype, false, `${key} is not inherited`);
        assert.equal(Object.hasOwn(style, key), true, `${key} is exposed on the instance`);
        assert(Object.keys(style).includes(key));
        assert.deepEqual(Object.getOwnPropertyDescriptor(style, key), {
            value:'', writable:true, enumerable:true, configurable:true,
        });
    }
    for (const key of ['cssText', 'length', 'parentRule', 'getPropertyValue', 'setProperty']) {
        assert.equal(key in context.CSSStyleDeclaration.prototype, true);
        assert.equal(Object.hasOwn(style, key), false);
    }
});

test('HTML, SVG, computed and newly constructed styles expose the same interface prototype', t => {
    const { context, domWindow } = setup(t);
    const div = domWindow.document.createElement('div');
    const svg = domWindow.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    domWindow.document.body.append(div, svg);
    assert.equal(div.style, div.style);
    for (const style of [div.style, svg.style, context.getComputedStyle(div), new context.CSSStyleDeclaration()]) {
        assert.equal(Object.getPrototypeOf(style), context.CSSStyleDeclaration.prototype);
        assert.equal(style.constructor, context.CSSStyleDeclaration);
        assert(style instanceof context.CSSStyleDeclaration);
        assert.equal(Object.hasOwn(style, 'blockSize'), true);
        assert.equal(Object.getOwnPropertyDescriptor(style, 'blockSize').get, undefined);
    }
});

test('property, alias, attribute and cssText changes remain synchronized', t => {
    const { domWindow } = setup(t);
    const element = domWindow.document.createElement('div');
    element.setAttribute('style', 'block-size: 12px; inline-size: 23px;');
    const style = element.style;
    assert.equal(style.blockSize, '12px');
    style.blockSize = '34px';
    assert.equal(style['block-size'], '34px');
    assert.equal(Object.getOwnPropertyDescriptor(style, 'blockSize').value, '34px');
    assert.match(element.getAttribute('style'), /block-size: 34px/);
    style.setProperty('inline-size', '45px');
    assert.equal(style.inlineSize, '45px');
    style.cssText = 'block-size: 56px; color: red;';
    assert.equal(style.blockSize, '56px');
    assert.equal(style.inlineSize, '');
    element.style = 'inline-size: 67px;';
    assert.equal(element.style, style);
    assert.equal(style.blockSize, '');
    assert.equal(style.inlineSize, '67px');
    assert.equal(style.removeProperty('inline-size'), '67px');
    assert.equal(Object.getOwnPropertyDescriptor(style, 'inlineSize').value, '');
});

test('reflection preserves expando descriptors and virtual CSS properties', t => {
    const { domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    style.blockSize = '100px';
    assert.equal(delete style.blockSize, true);
    assert.equal(style.blockSize, '100px');
    Object.defineProperty(style, 'customValue', { value:123, configurable:false });
    assert.equal(style.customValue, 123);
    assert.equal(Object.getOwnPropertyDescriptor(style, 'customValue').configurable, false);
    assert.equal(Reflect.preventExtensions(style), false);
    assert.equal(new Set(Reflect.ownKeys(style)).size, Reflect.ownKeys(style).length);
    assert.equal(Reflect.defineProperty(style, 'blockSize', { value:'111px', configurable:true }), true);
    assert.equal(style.blockSize, '111px');
    assert.equal(Object.getOwnPropertyDescriptor(style, 'blockSize').value, '111px');
});

test('the adapter preserves existing valid values and does not implement layout', t => {
    const { domWindow } = setup(t);
    const element = domWindow.document.createElement('div');
    const raw = new JSDOM('<!doctype html><body></body>');
    t.after(() => raw.window.close());
    const baseline = raw.window.document.createElement('div');
    for (const value of ['100px', 'calc(100% - 12px)', 'clamp(10px, 5vw, 100px)']) {
        element.style.blockSize = value;
        baseline.style.blockSize = value;
        assert.equal(element.style.blockSize, baseline.style.blockSize);
        assert.equal(element.style.getPropertyValue('block-size'), baseline.style.getPropertyValue('block-size'));
    }
    element.style.cssText = baseline.style.cssText = 'block-size: 85.5px; inline-size: 145.2px;';
    domWindow.document.body.appendChild(element);
    raw.window.document.body.appendChild(baseline);
    assert.deepEqual(element.getBoundingClientRect(), baseline.getBoundingClientRect());
    assert.equal(element.getBoundingClientRect().width, 0);
});

test('other jsdom windows and the shared cssstyle prototype remain unmodified', t => {
    const raw = new JSDOM('<!doctype html><body></body>');
    t.after(() => raw.window.close());
    const original = raw.window.CSSStyleDeclaration;
    const descriptors = Object.getOwnPropertyDescriptors(original.prototype);
    const { context, domWindow } = setup(t);
    assert.notEqual(context.CSSStyleDeclaration, original);
    assert.deepEqual(Object.getOwnPropertyDescriptors(original.prototype), descriptors);
    assert.equal('blockSize' in original.prototype, true);
    const rawStyle = raw.window.document.createElement('div').style;
    assert.equal(Object.hasOwn(rawStyle, 'blockSize'), false);
    assert.equal(Object.hasOwn(domWindow.document.createElement('div').style, 'blockSize'), true);
});

test('non-CSS properties honor setters on an explicitly changed interface prototype', t => {
    const { domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    const prototype = Object.create(Object.getPrototypeOf(style), {
        example: { get() { return this.saved; }, set(value) { this.saved = value; }, configurable:true },
    });
    Object.setPrototypeOf(style, prototype);
    style.example = 123;
    assert.equal(style.saved, 123);
    assert.equal(style.example, 123);
    assert.equal(Object.hasOwn(style, 'example'), false);
    style.blockSize = '45px';
    assert.equal(style.getPropertyValue('block-size'), '45px');
});

test('installation is idempotent and jquery still reads and writes the same style object', t => {
    const { domWindow } = setup(t);
    const { installCSSStyleDeclarationCompatibility } = require('./css-style-declaration-compat');
    const constructor = domWindow.CSSStyleDeclaration;
    const computed = domWindow.getComputedStyle;
    const element = domWindow.document.createElement('div');
    domWindow.document.body.appendChild(element);
    const style = element.style;
    assert.equal(installCSSStyleDeclarationCompatibility(domWindow), constructor);
    assert.equal(domWindow.getComputedStyle, computed);
    assert.equal(element.style, style);
    domWindow.eval(fs.readFileSync(path.join(__dirname, 'jquery.js'), 'utf8'));
    domWindow.jQuery(element).css({ blockSize:'21px', inlineSize:'32px', color:'red' });
    assert.equal(domWindow.jQuery(element).css('blockSize'), '21px');
    assert.equal(style.inlineSize, '32px');
    assert.equal(Object.getOwnPropertyDescriptor(style, 'blockSize').value, '21px');
});

test('explicit declaration subclasses keep their prototype and inherited methods', t => {
    const { context } = setup(t);
    class CustomStyle extends context.CSSStyleDeclaration {
        describe() { return this.blockSize; }
    }
    const style = new CustomStyle();
    assert(style instanceof CustomStyle);
    assert(style instanceof context.CSSStyleDeclaration);
    assert.equal(Object.getPrototypeOf(style), CustomStyle.prototype);
    style.blockSize = '12px';
    assert.equal(style.describe(), '12px');
    assert.equal(Object.getOwnPropertyDescriptor(style, 'blockSize').value, '12px');
});

test('virtual data descriptors read through the same receiver as direct CSS access', t => {
    const { context, domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    style.color = 'red';
    context.CSSStyleDeclaration.prototype.getPropertyValue = () => 'changed';
    assert.equal(style.color, 'changed');
    assert.equal(Object.getOwnPropertyDescriptor(style, 'color').value, style.color);
});

test('prototype changes reject direct and indirect cycles', t => {
    const { context, domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    assert.equal(Reflect.setPrototypeOf(style, style), false);
    assert.equal(Reflect.setPrototypeOf(style, Object.create(style)), false);
    assert.equal(Object.getPrototypeOf(style), context.CSSStyleDeclaration.prototype);
    style.cssText = 'color: red;';
    assert.equal(style.color, 'red');
});

for (const [camel, dashed] of [['blockSize', 'block-size'], ['inlineSize', 'inline-size']]) {
    test(`${dashed}: invalid assignments preserve the previous declaration and priority`, t => {
        const { domWindow } = setup(t);
        const element = domWindow.document.createElement('div');
        const style = element.style;
        const valid = 'clamp(10px, 5vw, 100px)';
        style.setProperty(dashed, valid, 'important');
        const previous = element.getAttribute('style');
        for (const invalid of ['invalid-value-test', 'not-a-size', 'red', '12unknown', '-1px', '10px 20px', '5px !important',
            'calc(foo)', 'calc(10px + )', 'calc(10px + 1s)', 'calc(10px + 1)', 'clamp(1px, 2px)', 'var(size)']) {
            for (const assign of [v => { style[camel] = v; }, v => { style[dashed] = v; }, v => style.setProperty(dashed, v)]) {
                assign(invalid);
                assert.equal(style[camel], valid, `${invalid} is ignored`);
                assert.equal(style.getPropertyValue(dashed), valid);
                assert.equal(style.getPropertyPriority(dashed), 'important');
                assert.equal(Object.getOwnPropertyDescriptor(style, camel).value, valid);
                assert.equal(element.getAttribute('style'), previous);
            }
        }
    });
}

test('invalid logical sizes on an empty declaration do not create properties or notifications', t => {
    const { context } = setup(t);
    const changes = [];
    const style = new context.CSSStyleDeclaration(value => changes.push(value));
    style.blockSize = 'not-a-size';
    style.setProperty('inline-size', 'not-a-size', 'important');
    assert.equal(style.blockSize, '');
    assert.equal(style.inlineSize, '');
    assert.equal(style.length, 0);
    assert.equal(style.cssText, '');
    assert.deepEqual(changes, []);
    style.blockSize = '100px';
    assert.equal(changes.length, 1);
    style.blockSize = 'not-a-size';
    assert.equal(changes.length, 1);
    style.blockSize = '';
    assert.equal(style.blockSize, '');
    style.inlineSize = '20px';
    style.inlineSize = null;
    assert.equal(style.inlineSize, '');
});

test('invalid logical sizes in replacement declarations are dropped, not carried over', t => {
    const { domWindow } = setup(t);
    const element = domWindow.document.createElement('div');
    const style = element.style;
    style.blockSize = '10px';
    style.cssText = 'block-size: 20px; block-size: not-a-size; color: red; inline-size: not-a-size;';
    assert.equal(style.blockSize, '20px');
    assert.equal(style.inlineSize, '');
    assert.equal(style.color, 'red');
    element.style = 'block-size: not-a-size; color: blue;';
    assert.equal(style.blockSize, '');
    assert.equal(style.color, 'blue');
    element.setAttribute('style', 'block-size: 30px; block-size: not-a-size; color: green;');
    assert.equal(style.blockSize, '30px');
    assert.equal(style.color, 'green');
});

test('valid logical size expressions and custom properties are not mistaken for invalid values', t => {
    const { domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    for (const value of ['10px', '25%', 'auto', 'min-content', 'max-content', 'inherit', 'initial', 'unset', 'revert',
        'calc(100% - 12px)', 'clamp(10px, 5vw, 100px)', 'min(20px, 10vw)', 'max(1em, 20px)',
        'calc((2 + 3) * 1px)', 'var(--size)', 'var(--size, 10px)', 'env(safe-area-inset-top)']) {
        style.blockSize = value;
        assert.equal(style.blockSize, value, `${value} is retained`);
    }
    style.setProperty('--size', 'arbitrary-unresolved-value');
    assert.equal(style.getPropertyValue('--size'), 'arbitrary-unresolved-value');
});

test('style attributes set before first access are parsed without rewriting attribute text', t => {
    const { domWindow } = setup(t);
    const element = domWindow.document.createElement('div');
    const text = 'block-size: 23px; block-size: not-a-size; inline-size: not-a-size; color: red;';
    element.setAttribute('style', text);
    assert.equal(element.style.blockSize, '23px');
    assert.equal(element.style.inlineSize, '');
    assert.equal(element.getAttribute('style'), text);
});

test('var-containing declarations defer grammar checks until substitution', t => {
    const { domWindow } = setup(t);
    const style = domWindow.document.createElement('div').style;
    for (const value of ['calc(10px + red + var(--size))', 'calc(var(--size) + 1s)', 'calc(var(--size) + )']) {
        style.blockSize = '17px';
        style.blockSize = value;
        assert.equal(style.blockSize, value);
    }
});

test('empty or invalid-priority replacement declarations do not erase earlier valid entries', t => {
    const { domWindow } = setup(t);
    for (const invalid of ['', '!important', '10px !foo', '10px !important !important']) {
        const text = `block-size: 12px; block-size: ${invalid}; color: red;`;
        const element = domWindow.document.createElement('div');
        element.style.cssText = text;
        assert.equal(element.style.blockSize, '12px', text);
        assert.equal(element.style.color, 'red');
        const initial = domWindow.document.createElement('div');
        initial.setAttribute('style', text);
        assert.equal(initial.style.blockSize, '12px', text);
        assert.equal(initial.style.color, 'red');
        assert.equal(initial.getAttribute('style'), text);
    }
});

test('computed style validates the original attribute before any inline style access', t => {
    const { domWindow } = setup(t);
    const element = domWindow.document.createElement('div');
    element.setAttribute('style', 'block-size: 12px; block-size: not-a-size;');
    domWindow.document.body.appendChild(element);
    assert.equal(domWindow.getComputedStyle(element).blockSize, '12px');
});

test('logical size priority accepts case-insensitive important but ignores invalid priorities', t => {
    const { domWindow } = setup(t);
    for (const priority of ['IMPORTANT', 'Important', 'important']) {
        const element = domWindow.document.createElement('div');
        element.style.cssText = `block-size: 12px; block-size: 10px !${priority}; color: red;`;
        assert.equal(element.style.blockSize, '10px');
        assert.equal(element.style.getPropertyPriority('block-size'), 'important');
        element.style.setProperty('block-size', '20px', priority);
        assert.equal(element.style.blockSize, '20px');
        assert.equal(element.style.getPropertyPriority('block-size'), 'important');
        element.style.setProperty('block-size', '30px', 'not-important');
        assert.equal(element.style.blockSize, '20px');
        assert.equal(element.style.getPropertyPriority('block-size'), 'important');
        element.style.setProperty('block-size', '', 'not-important');
        assert.equal(element.style.blockSize, '');
    }
});
