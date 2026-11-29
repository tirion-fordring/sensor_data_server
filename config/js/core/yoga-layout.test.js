'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('@babel/parser');

const source = fs.readFileSync(path.join(__dirname, '..', 'temp_click.js'), 'utf8');
const body = parser.parse(source).program.body;
const installation = body.find(node => node.type === 'ExpressionStatement'
    && node.expression.type === 'CallExpression' && node.expression.callee.name === 'installYogaLayout');
const documentInit = body.find(node => node.type === 'VariableDeclaration'
    && node.declarations.some(declaration => declaration.id.name === 'domDocument'));

// Execute the real initialization only, not widgets, replay, SDK or requests.
function setup(t, html = '<!doctype html><html><body style="margin:0"></body></html>') {
    const context = vm.createContext({ require, 占位符source:html });
    vm.runInContext(source.slice(0, (installation || documentInit).end)
        .replaceAll('占位符href', 'https://layout.test/'), context);
    const window = vm.runInContext('domWindow', context);
    t.after(() => window.close());
    return { window, context, document:window.document };
}
const near = (actual, expected) => assert(Math.abs(actual - expected) < 0.001, `${actual} != ${expected}`);

test('the actual template quantizes logical sizes to Blink layout units', t => {
    const { window, document } = setup(t);
    const parent = document.createElement('div');
    parent.style.cssText = 'position:absolute;left:-9999px;visibility:hidden;';
    const child = document.createElement('div');
    child.style.cssText = 'font-size:16.5px;block-size:85.5px;inline-size:145.2px;';
    child.textContent = 'Browser Test 12345';
    parent.appendChild(child);
    document.body.appendChild(parent);
    const rect = child.getBoundingClientRect();
    assert(rect instanceof window.DOMRect);
    assert.equal(rect.width, 145.1875);
    near(rect.height, 85.5);
    assert.equal(rect.width.toFixed(4), '145.1875');
    assert.equal(rect.height.toFixed(4), '85.5000');
    assert.equal(rect.right, rect.left + rect.width);
    assert.equal(child.style.inlineSize, '145.2px');
    assert.equal(child.style.getPropertyValue('inline-size'), '145.2px');
});

test('measurements follow changes in dimensions rather than a fixed sample rectangle', t => {
    const { document } = setup(t);
    const child = document.createElement('div');
    document.body.appendChild(child);
    for (const [width, height] of [[123.25, 47.75], [311.5, 19.125], [80, 160]]) {
        child.style.cssText = `width:${width}px;height:${height}px;`;
        const rect = child.getBoundingClientRect();
        near(rect.width, width); near(rect.height, height);
    }
});

test('content-box adds padding and border while border-box includes them', t => {
    const { document } = setup(t);
    const child = document.createElement('div');
    document.body.appendChild(child);
    child.style.cssText = 'width:100px;height:40px;padding:5px;border:2px solid red;';
    near(child.getBoundingClientRect().width, 114);
    near(child.getBoundingClientRect().height, 54);
    child.style.boxSizing = 'border-box';
    near(child.getBoundingClientRect().width, 100);
    near(child.getBoundingClientRect().height, 40);
});

test('Yoga distributes flex space and resolves a percentage child width', t => {
    const { document } = setup(t);
    const parent = document.createElement('div');
    parent.style.cssText = 'display:flex;width:300px;height:50px;';
    const first = document.createElement('div'), second = document.createElement('div');
    first.style.cssText = 'width:100px;'; second.style.cssText = 'flex-grow:1;';
    parent.append(first, second); document.body.appendChild(parent);
    near(first.getBoundingClientRect().width, 100);
    near(second.getBoundingClientRect().width, 200);
    parent.style.display = 'block'; first.style.width = '50%';
    near(first.getBoundingClientRect().width, 150);
});

test('display:none and detached elements have zero rectangles but visibility:hidden keeps layout', t => {
    const { document } = setup(t);
    const parent = document.createElement('div'), child = document.createElement('div');
    child.style.cssText = 'width:23px;height:41px;visibility:hidden;';
    parent.appendChild(child);
    assert.equal(child.getBoundingClientRect().width, 0);
    document.body.appendChild(parent);
    near(child.getBoundingClientRect().width, 23);
    parent.style.display = 'none';
    const rect = child.getBoundingClientRect();
    assert.equal(rect.width, 0); assert.equal(rect.height, 0); assert.equal(rect.x, 0);
});

test('the first two CSS fixes remain active while layout is enabled', t => {
    const { window, document } = setup(t);
    const child = document.createElement('div'); document.body.appendChild(child);
    assert.equal('blockSize' in window.CSSStyleDeclaration.prototype, false);
    assert.equal(Object.hasOwn(child.style, 'blockSize'), true);
    child.style.blockSize = '85.5px'; child.style.inlineSize = '145.2px';
    child.style.blockSize = 'invalid-value-test';
    assert.equal(child.style.blockSize, '85.5px');
    near(child.getBoundingClientRect().height, 85.5);
});

test('relative units and supported math use the configured viewport and font sizes', t => {
    const { document, context } = setup(t);
    context.innerWidth = 800; context.innerHeight = 600;
    const child = document.createElement('div'); document.body.appendChild(child);
    child.style.cssText = 'font-size:20px;inline-size:calc(50vw - 12px);block-size:2em;';
    near(child.getBoundingClientRect().width, 388); near(child.getBoundingClientRect().height, 40);
    child.style.inlineSize = 'clamp(10px, 5vw, 100px)';
    near(child.getBoundingClientRect().width, 40);
    child.style.setProperty('--size', '123.25px'); child.style.inlineSize = 'var(--size)';
    near(child.getBoundingClientRect().width, 123.25);
    context.innerWidth = 1000; child.style.inlineSize = '10vw';
    near(child.getBoundingClientRect().width, 100);
});

test('proxy-wrapped jsdom elements resolve to their real node in the Yoga tree', t => {
    const { document } = setup(t);
    const child = document.createElement('div');
    child.style.cssText = 'width:99.5px;height:45.25px;'; document.body.appendChild(child);
    const proxy = new Proxy(child, { get(target, key) { return target[key]; } });
    near(proxy.getBoundingClientRect().width, 99.5);
    near(proxy.getBoundingClientRect().height, 45.25);
});

test('disposal restores native jsdom geometry without changing the CSS adapters', t => {
    const { document, window } = setup(t);
    const { installYogaLayout } = require('./yoga-layout-adapter');
    const controller = installYogaLayout(window);
    const constructor = window.CSSStyleDeclaration;
    const child = document.createElement('div'); child.style.cssText = 'width:50px;height:20px;';
    document.body.appendChild(child); near(child.getBoundingClientRect().width, 50);
    controller.dispose(); controller.dispose();
    assert.equal(child.getBoundingClientRect().width, 0);
    assert.equal(window.CSSStyleDeclaration, constructor);
    assert.equal('blockSize' in constructor.prototype, false);
});

test('unsupported text measurement and transforms are disclosed in diagnostics', t => {
    const { document, window } = setup(t);
    const child = document.createElement('div'); child.textContent = 'unmeasured text';
    child.style.transform = 'scale(2)'; document.body.appendChild(child);
    child.getBoundingClientRect();
    const diagnostics = require('./yoga-layout-adapter').installYogaLayout(window).getDiagnostics();
    assert(diagnostics.includes('intrinsic-text-measurement-is-not-implemented'));
    assert(diagnostics.includes('transforms-are-not-applied'));
});

test('percentage font sizes use the parent font size rather than container width', t => {
    const { document } = setup(t);
    document.body.style.fontSize = '16px';
    const child = document.createElement('div');
    child.style.cssText = 'font-size:125%;width:1em;height:1em;'; document.body.appendChild(child);
    near(child.getBoundingClientRect().width, 20); near(child.getBoundingClientRect().height, 20);
});

test('percentage content boxes use the parent size after flex distribution', t => {
    const { document } = setup(t);
    document.body.innerHTML = '<div style="display:flex;width:300px"><div style="width:100px"></div><div style="flex-grow:1"><div id="target" style="width:50%;padding:10px;height:20px"></div></div></div>';
    near(document.getElementById('target').getBoundingClientRect().width, 120);
});

test('percentage math uses the containing width after max-width constraints', t => {
    const { document } = setup(t);
    document.body.innerHTML = '<div style="width:300px;max-width:100px"><div id="target" style="width:calc(50% + 10px);height:20px"></div></div>';
    near(document.getElementById('target').getBoundingClientRect().width, 60);
});

test('percentage heights under an indefinite block height remain auto', t => {
    const { document } = setup(t);
    document.body.innerHTML = '<div><div id="target" style="width:10px;height:50%"></div></div>';
    near(document.getElementById('target').getBoundingClientRect().height, 0);
});

test('unresolved percentage heights do not fall back to parent width for padding or math', t => {
    const { document } = setup(t);
    for (const [css, expected] of [
        ['height:50%;padding:10px', 20],
        ['height:50%;border:2px solid red', 4],
        ['height:calc(50% + 10px)', 0],
    ]) {
        document.body.innerHTML = `<div><div id="target" style="width:10px;${css}"></div></div>`;
        near(document.getElementById('target').getBoundingClientRect().height, expected);
    }
});

test('quantization truncates rather than rounds and preserves exact 1/64 boundaries', t => {
    const { document } = setup(t);
    const child = document.createElement('div'); document.body.appendChild(child);
    for (const [input, expected] of [
        ['0.01', 0], ['0.015625', 0.015625], ['0.015624', 0],
        ['0.015626', 0.015625], ['0.03', 0.015625],
        ['10.2', 10.1875], ['145.199', 145.1875], ['145.203125', 145.203125],
        ['85.5', 85.5], ['100', 100],
    ]) {
        child.style.cssText = `width:${input}px;height:${input}px;`;
        const rect = child.getBoundingClientRect();
        assert.equal(rect.width, expected, input);
        assert.equal(rect.height, expected, input);
        assert.equal(child.style.width, `${input}px`);
    }
});

test('negative offsets truncate toward zero instead of flooring', t => {
    const { document } = setup(t);
    const child = document.createElement('div'); document.body.appendChild(child);
    child.style.cssText = 'position:relative;left:-10.2px;top:-0.03px;width:10.2px;height:0.03px;';
    const rect = child.getBoundingClientRect();
    assert.equal(rect.x, -10.1875); assert.equal(rect.y, -0.015625);
    assert.equal(rect.width, 10.1875); assert.equal(rect.height, 0.015625);
    assert.equal(rect.right, 0); assert.equal(rect.bottom, 0);
});

test('box lengths are quantized before addition, not just at the DOMRect output', t => {
    const { document } = setup(t);
    const child = document.createElement('div'); document.body.appendChild(child);
    child.style.cssText = 'width:10.2px;height:20.2px;padding:0.2px;border:1px solid red;';
    let rect = child.getBoundingClientRect();
    assert.equal(rect.width, 12.5625); assert.equal(rect.height, 22.5625);
    child.style.boxSizing = 'border-box';
    rect = child.getBoundingClientRect();
    assert.equal(rect.width, 10.1875); assert.equal(rect.height, 20.1875);
});

test('math is evaluated before quantization and does not quantize CSS tokens or font sizes', t => {
    const { document } = setup(t);
    const child = document.createElement('div'); document.body.appendChild(child);
    child.style.cssText = 'font-size:16.01px;width:2em;height:calc(10.01px + 0.01px);';
    let rect = child.getBoundingClientRect();
    assert.equal(rect.width, 32.015625); assert.equal(rect.height, 10.015625);
    child.style.inlineSize = 'clamp(10px, 10.2px, 20px)';
    rect = child.getBoundingClientRect();
    assert.equal(rect.width, 10.1875);
});

test('percentage and calc sizes use quantized parent content sizes', t => {
    const { document } = setup(t);
    document.body.innerHTML = '<div style="width:10.2px;height:20.2px"><div id="target" style="width:50%;height:50%;padding:0.2px"></div></div>';
    const child = document.getElementById('target');
    let rect = child.getBoundingClientRect();
    assert.equal(rect.width, 5.46875); assert.equal(rect.height, 10.46875);
    child.style.width = 'calc(50% + 0.01px)';
    rect = child.getBoundingClientRect();
    assert.equal(rect.width, 5.46875);
});

test('fractional block heights determine subsequent sibling positions after quantization', t => {
    const { document } = setup(t);
    document.body.innerHTML = '<div style="height:10.2px"></div><div style="height:10.2px"></div><div id="target" style="height:1px"></div>';
    assert.equal(document.getElementById('target').getBoundingClientRect().top, 20.375);
});

test('fractional min/max constraints and flex basis enter Yoga as layout units', t => {
    const { document } = setup(t);
    document.body.innerHTML = '<div style="width:30.2px;max-width:10.2px"><div id="target" style="width:100%;min-height:10.2px"></div></div>';
    let rect = document.getElementById('target').getBoundingClientRect();
    assert.equal(rect.width, 10.1875); assert.equal(rect.height, 10.1875);
    document.body.innerHTML = '<div style="display:flex;width:100px;gap:0.2px"><div style="flex:0 0 10.2px"></div><div id="target" style="flex:0 0 10.2px"></div></div>';
    rect = document.getElementById('target').getBoundingClientRect();
    assert.equal(rect.left, 10.375); assert.equal(rect.width, 10.1875);
});

test('percentage flex bases are quantized before sibling placement on both main axes', t => {
    const { document } = setup(t);
    for (const direction of ['row', 'column']) {
        const dimension = direction === 'row' ? 'width' : 'height';
        const position = direction === 'row' ? 'left' : 'top';
        for (const basis of ['40%', 'calc(40% + 0px)']) {
            document.body.innerHTML = `<div style="display:flex;flex-direction:${direction};${dimension}:10.2px">`
                + `<div style="flex:0 0 ${basis}"></div>`.repeat(3) + '</div>';
            const children = document.body.firstElementChild.children;
            assert.equal(children[0].getBoundingClientRect()[dimension], 4.0625, `${direction} ${basis}`);
            assert.equal(children[2].getBoundingClientRect()[position], 8.125, `${direction} ${basis}`);
        }
    }
});

test('percentage right and bottom offsets are quantized before subtraction', t => {
    const { document } = setup(t);
    for (const [offset, expected] of [['40%', 5.125], ['calc(40% + 0px)', 5.125], ['-40%', 13.25]]) {
        document.body.innerHTML = `<div style="position:relative;width:10.2px;height:10.2px"><div id="target" style="position:absolute;right:${offset};bottom:${offset};width:1px;height:1px"></div></div>`;
        const rect = document.getElementById('target').getBoundingClientRect();
        assert.equal(rect.left, expected, offset); assert.equal(rect.top, expected, offset);
    }
});
