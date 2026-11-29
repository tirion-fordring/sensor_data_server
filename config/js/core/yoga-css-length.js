'use strict';
const css = require('css-tree');

// Resolve the supported CSS length subset to CSS pixels before passing it to
// Yoga. This is not a style parser/cascade replacement and never edits CSSOM.
function resolveLength(input, context, depth = 0) {
    if (typeof input !== 'string' || !input.trim() || depth > 16) return undefined;
    function evaluate(node) {
        if (node.type === 'Number') return Number(node.value);
        if (node.type === 'Percentage') return Number.isFinite(context.reference)
            ? Number(node.value) * context.reference / 100 : undefined;
        if (node.type === 'Dimension') {
            const factors = { px:1, em:context.fontSize, rem:context.rootFontSize,
                vw:context.viewport.width / 100, vh:context.viewport.height / 100,
                vmin:Math.min(context.viewport.width, context.viewport.height) / 100,
                vmax:Math.max(context.viewport.width, context.viewport.height) / 100,
                in:96, cm:96 / 2.54, mm:96 / 25.4, q:96 / 101.6, pt:96 / 72, pc:16 };
            const factor = factors[node.unit.toLowerCase()];
            return factor === undefined ? undefined : Number(node.value) * factor;
        }
        if (node.type === 'Parentheses') return expression(node.children.toArray());
        if (node.type !== 'Function') return undefined;
        const name = node.name.toLowerCase(), parts = node.children.toArray();
        if (name === 'var') {
            if (parts[0]?.type !== 'Identifier') return undefined;
            const variable = context.variable(parts[0].name);
            const comma = parts.findIndex(part => part.type === 'Operator' && part.value.trim() === ',');
            const fallback = comma < 0 ? '' : parts.slice(comma + 1).map(part => css.generate(part)).join(' ');
            return resolveLength(variable || fallback, context, depth + 1);
        }
        if (name === 'calc') return expression(parts);
        if (!['min', 'max', 'clamp'].includes(name)) return undefined;
        const groups = [[]];
        for (const part of parts) {
            if (part.type === 'Operator' && part.value.trim() === ',') groups.push([]);
            else groups[groups.length - 1].push(part);
        }
        const values = groups.map(expression);
        if (!values.every(Number.isFinite)) return undefined;
        if (name === 'min') return Math.min(...values);
        if (name === 'max') return Math.max(...values);
        return values.length === 3 ? Math.max(values[0], Math.min(values[1], values[2])) : undefined;
    }
    function expression(parts) {
        let index = 0;
        const op = node => node?.type === 'Operator' ? node.value.trim() : '';
        function product() {
            let value = parts[index] ? evaluate(parts[index++]) : undefined;
            while (['*', '/'].includes(op(parts[index]))) {
                const operator = op(parts[index++]);
                const right = parts[index] ? evaluate(parts[index++]) : undefined;
                value = operator === '*' ? value * right : value / right;
            }
            return value;
        }
        let value = product();
        while (['+', '-'].includes(op(parts[index]))) {
            const operator = op(parts[index++]), right = product();
            value = operator === '+' ? value + right : value - right;
        }
        return index === parts.length && Number.isFinite(value) ? value : undefined;
    }
    try { return expression(css.parse(input, { context:'value' }).children.toArray()); }
    catch { return undefined; }
}

module.exports = { resolveLength };
