'use strict';

const css = require('css-tree');
const properties = new Set(['block-size', 'inline-size']);
const mathFunctions = new Set(['calc', 'min', 'max', 'clamp']);
const unknown = Symbol('deferred CSS value');
const children = node => node.children.toArray();
const operator = node => node?.type === 'Operator' ? node.value.trim() : null;

function isLogicalSizeProperty(name) {
    return typeof name === 'string' && properties.has(name.toLowerCase());
}

function validSubstitution(node) {
    const parts = children(node);
    const name = node.name.toLowerCase();
    const comma = parts.findIndex(part => operator(part) === ',');
    const head = comma < 0 ? parts : parts.slice(0, comma);
    if (head[0]?.type !== 'Identifier') return false;
    if (name === 'var') return head.length === 1 && /^--.+/.test(head[0].name);
    return head.slice(1).every(part => part.type === 'Number'
        && /^\d+$/.test(part.value));
}

// css-tree 3 validates ordinary property grammars but treats calc() contents
// permissively. Check supported math structure/types separately instead of
// accepting every function-looking string or rejecting valid clamp()/var().
function expressionType(parts) {
    let index = 0;
    function product() {
        let left = atomType(parts[index++]);
        while (index < parts.length && ['*', '/'].includes(operator(parts[index]))) {
            const op = operator(parts[index++]);
            const right = atomType(parts[index++]);
            if (left === null || right === null) return null;
            left = left === unknown || right === unknown ? unknown
                : op === '*' ? left + right : left - right;
        }
        return left;
    }
    let left = product();
    while (index < parts.length && ['+', '-'].includes(operator(parts[index]))) {
        const op = parts[index++];
        // CSS binary + and - require surrounding whitespace.
        if (!/^\s[+-]\s$/.test(op.value)) return null;
        const right = product();
        if (left === null || right === null) return null;
        left = left === unknown || right === unknown ? unknown : left === right ? left : null;
    }
    return index === parts.length ? left : null;
}

function atomType(node) {
    if (!node) return null;
    if (node.type === 'Number') return 0;
    if (node.type === 'Percentage') return 1;
    if (node.type === 'Dimension') {
        return css.lexer.matchType('length', css.generate(node)).matched ? 1 : null;
    }
    if (node.type === 'Parentheses') return expressionType(children(node));
    if (node.type === 'Identifier' && ['e', 'pi', 'infinity', '-infinity', 'nan'].includes(node.name.toLowerCase())) return 0;
    if (node.type !== 'Function') return null;
    const name = node.name.toLowerCase();
    if (name === 'var' || name === 'env') return validSubstitution(node) ? unknown : null;
    if (!mathFunctions.has(name)) return null;
    const parts = children(node);
    if (name === 'calc') return expressionType(parts);
    const args = [[]];
    for (const part of parts) {
        if (operator(part) === ',') args.push([]);
        else args[args.length - 1].push(part);
    }
    if (name === 'clamp' && args.length !== 3) return null;
    const types = args.map(expressionType);
    if (types.some(type => type === null)) return null;
    if (types.includes(unknown)) return unknown;
    return types.every(type => type === types[0]) ? types[0] : null;
}

function validLogicalSize(name, value) {
    if (!isLogicalSizeProperty(name)) return true;
    // Empty/null remove a declaration; undefined keeps cssstyle's no-op behavior.
    if (value === '' || value === null || value === undefined) return true;
    try {
        const text = String(value);
        const ast = css.parse(text, { context:'value' });
        const parts = children(ast);
        if (!parts.length) return false;
        let invalidSubstitution = false, invalidMath = false, deferred = false;
        css.walk(ast, node => {
            if (node.type !== 'Function') return;
            const functionName = node.name.toLowerCase();
            if (functionName === 'var' || functionName === 'env') {
                if (!validSubstitution(node)) invalidSubstitution = true;
                deferred = true;
            } else if (mathFunctions.has(functionName) && atomType(node) === null) {
                invalidMath = true;
            }
        });
        if (invalidSubstitution) return false;
        if (deferred) return true; // Substitution is checked at computed-value time.
        if (invalidMath) return false;
        if (parts.length === 1 && parts[0].type === 'Function' && mathFunctions.has(parts[0].name.toLowerCase())) {
            return atomType(parts[0]) === 1;
        }
        if (parts.length === 1 && ['Dimension', 'Percentage'].includes(parts[0].type)
            && Number(parts[0].value) < 0) return false;
        return Boolean(css.lexer.matchProperty(name.toLowerCase(), ast).matched);
    } catch {
        return false;
    }
}

function filterInvalidLogicalSizes(value) {
    const text = String(value);
    try {
        const ast = css.parse(text, { context:'declarationList', positions:true, onParseError() {} });
        const ranges = [];
        ast.children.forEach(node => {
            if (node.type === 'Raw' && /^\s*(block-size|inline-size)\s*:/i.test(node.value)) {
                const end = node.loc.end.offset;
                ranges.push([node.loc.start.offset, text[end] === ';' ? end + 1 : end]);
                return;
            }
            if (node.type !== 'Declaration' || !isLogicalSizeProperty(node.property)) return;
            const input = text.slice(node.value.loc.start.offset, node.value.loc.end.offset);
            const namedPriority = typeof node.important === 'string' && node.important.toLowerCase() === 'important';
            if (!input.trim() || (node.important !== false && node.important !== true && !namedPriority)
                || !validLogicalSize(node.property, input)) {
                const end = node.loc.end.offset;
                ranges.push([node.loc.start.offset, text[end] === ';' ? end + 1 : end]);
            } else if (namedPriority) {
                // The older declaration-list backend only recognizes lowercase.
                ranges.push([node.value.loc.end.offset, node.loc.end.offset, ' !important']);
            }
        });
        let filtered = text;
        for (const [start, end, replacement = ''] of ranges.reverse()) {
            filtered = filtered.slice(0, start) + replacement + filtered.slice(end);
        }
        return filtered;
    } catch {
        return text; // Let the existing declaration-list parser handle syntax errors.
    }
}

module.exports = { isLogicalSizeProperty, validLogicalSize, filterInvalidLogicalSizes };
