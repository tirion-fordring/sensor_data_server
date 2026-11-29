'use strict';
const css = require('css-tree');
const { parseColor } = require('cssstyle/lib/parsers');
const wide = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
const systems = new Set(['accentcolor', '-webkit-focus-ring-color']);
const parts = ['outline-width', 'outline-style', 'outline-color'];
const supported = new Set(['color', 'outline', ...parts]);
const styles = new Set(['auto', 'none', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset']);
const aliases = { outlineColor:'outline-color', outlineWidth:'outline-width', outlineStyle:'outline-style' };
function property(name) {
    const text = String(name);
    return text.startsWith('--') ? text : aliases[text] || text.toLowerCase();
}
function color(value) {
    const text = String(value).trim(), lower = text.toLowerCase();
    if (systems.has(lower) || wide.has(lower) || lower === 'currentcolor') return lower;
    return parseColor(text);
}
function width(value) {
    const text = String(value).trim().toLowerCase();
    if (wide.has(text) || ['thin', 'medium', 'thick'].includes(text)) return text;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:px|em|rem|vw|vh|vmin|vmax|cm|mm|q|in|pt|pc)?$/i.test(text)) return undefined;
    if (Number(text) === 0) return '0px';
    return css.lexer.matchType('length', text).matched ? text : undefined;
}
function parseProperty(name, value) {
    const text = String(value).trim(), lower = text.toLowerCase();
    if (name === 'color' || name === 'outline-color') {
        const parsed = color(text); return parsed === undefined ? null : { [name]:parsed };
    }
    if (name === 'outline-width') {
        const parsed = width(text); return parsed === undefined ? null : { [name]:parsed };
    }
    if (name === 'outline-style') return styles.has(lower) || wide.has(lower) ? { [name]:lower } : null;
    if (name !== 'outline') return null;
    if (wide.has(lower)) return Object.fromEntries(parts.map(key => [key, lower]));
    try {
        const nodes = css.parse(text, { context:'value' }).children.toArray();
        if (!nodes.length || nodes.length > 3) return null;
        const values = {};
        for (const node of nodes) {
            const token = css.generate(node), normalized = token.toLowerCase();
            if (wide.has(normalized)) return null;
            const key = styles.has(normalized) ? 'outline-style' : width(token) !== undefined ? 'outline-width' : 'outline-color';
            if (values[key] !== undefined) return null;
            const parsed = parseProperty(key, token); if (!parsed) return null;
            values[key] = parsed[key];
        }
        return { 'outline-width':'medium', 'outline-style':'none', 'outline-color':'currentcolor', ...values };
    } catch { return null; }
}
function declarations(text) {
    const result = [];
    try {
        css.parse(String(text), { context:'declarationList', onParseError() {} }).children.forEach(node => {
            if (node.type !== 'Declaration') return;
            const name = node.property.toLowerCase();
            if (!supported.has(name)) return;
            const priority = node.important === true || String(node.important).toLowerCase() === 'important' ? 'important' : '';
            if (node.important && !priority) return;
            const values = parseProperty(name, css.generate(node.value));
            if (values) result.push({ values, priority });
        });
    } catch { /* Invalid declaration lists contribute no supported declarations. */ }
    return result;
}
module.exports = { property, color, parseProperty, declarations, supported, parts, systems, wide };
