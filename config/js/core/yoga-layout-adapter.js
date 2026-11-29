'use strict';
// Official synchronous WASM entrypoint: tested with Node 17/CommonJS. No
// browser process, network, packet fields or sample-specific dimensions.
// Scope: DOMRect measurements for a finite block/flex box subset. CSSOM stays
// untouched. This does not implement a browser's text shaping, grid, transforms,
// margin collapsing, or offset*/client*/scroll* geometry APIs. Each measurement
// recalculates from styles; getDiagnostics() describes approximations. dispose()
// (also called by window.close()) restores jsdom's original geometry method.
const Yoga = require('yoga-layout/sync').default;
const { resolveLength } = require('./yoga-css-length');
const installed = new WeakMap();

// Blink's ordinary LayoutUnit(float/double) conversion truncates toward zero
// in 1/64 CSS px units. Quantize resolved lengths, not CSS tokens or dimensionless
// numbers. This covers the adapter's supported geometry subset, not all of
// Blink's intermediate flex/text/transform rounding or int32 saturation rules.
// https://chromium.googlesource.com/chromium/src/+/HEAD/third_party/blink/renderer/platform/geometry/layout_unit.h
function layoutUnit(value) {
    if (!Number.isFinite(value)) return value; // Preserve unresolved lengths.
    return Math.trunc(value * 64) / 64 || 0; // Normalize negative zero.
}

function installYogaLayout(window, options = {}) {
    if (installed.has(window)) return installed.get(window);
    const config = Yoga.Config.create();
    config.setUseWebDefaults(true);
    // Yoga's pixel-grid rounding is not Blink's truncation. Keep it disabled;
    // perform layout-unit conversion explicitly at the adapter boundaries.
    config.setPointScaleFactor(0);
    const original = Object.getOwnPropertyDescriptor(window.Element.prototype, 'getBoundingClientRect');
    const originalClose = window.close;
    const getStyle = window.getComputedStyle.bind(window);
    let disposed = false, diagnostics = [];

    function measure(element) {
        // Keep jsdom's receiver checks; its zero rectangle is not used for a
        // connected, rendered element after this point.
        original.value.call(element);
        if (disposed) throw new Error('Yoga layout adapter is disposed');
        diagnostics = [];
        const notes = new Set();
        const note = code => { if (!notes.has(code)) { notes.add(code); diagnostics.push(code); } };
        if (!element.isConnected) return new window.DOMRect();
        const view = options.getViewport ? options.getViewport() : window;
        const viewport = { width:Number(view.width ?? view.innerWidth), height:Number(view.height ?? view.innerHeight) };
        if (!(viewport.width > 0 && viewport.height > 0)) throw new RangeError('Yoga requires a positive viewport');
        const styles = new WeakMap();
        const styleOf = el => {
            if (!styles.has(el)) styles.set(el, getStyle(el));
            return styles.get(el);
        };
        for (let el = element; el; el = el.parentElement) {
            if (styleOf(el).display === 'none') return new window.DOMRect();
        }
        let root, records, rootRecord;
        let measuredSizes = new WeakMap();
        let rootFontSize = 16;
        const directionMap = { row:Yoga.FLEX_DIRECTION_ROW, 'row-reverse':Yoga.FLEX_DIRECTION_ROW_REVERSE,
            column:Yoga.FLEX_DIRECTION_COLUMN, 'column-reverse':Yoga.FLEX_DIRECTION_COLUMN_REVERSE };
        const alignMap = { auto:Yoga.ALIGN_AUTO, normal:Yoga.ALIGN_STRETCH, stretch:Yoga.ALIGN_STRETCH,
            'flex-start':Yoga.ALIGN_FLEX_START, start:Yoga.ALIGN_FLEX_START,
            'flex-end':Yoga.ALIGN_FLEX_END, end:Yoga.ALIGN_FLEX_END, center:Yoga.ALIGN_CENTER,
            baseline:Yoga.ALIGN_BASELINE, 'space-between':Yoga.ALIGN_SPACE_BETWEEN, 'space-around':Yoga.ALIGN_SPACE_AROUND };
        const justifyMap = { normal:Yoga.JUSTIFY_FLEX_START, 'flex-start':Yoga.JUSTIFY_FLEX_START,
            start:Yoga.JUSTIFY_FLEX_START, 'flex-end':Yoga.JUSTIFY_FLEX_END, end:Yoga.JUSTIFY_FLEX_END,
            center:Yoga.JUSTIFY_CENTER, 'space-between':Yoga.JUSTIFY_SPACE_BETWEEN,
            'space-around':Yoga.JUSTIFY_SPACE_AROUND, 'space-evenly':Yoga.JUSTIFY_SPACE_EVENLY };
        const sides = [['Left', Yoga.EDGE_LEFT], ['Right', Yoga.EDGE_RIGHT], ['Top', Yoga.EDGE_TOP], ['Bottom', Yoga.EDGE_BOTTOM]];

        function build(el, parent) {
            const style = styleOf(el), node = Yoga.Node.create(config);
            const record = { element:el, node, parent, width:parent.width, height:undefined, fontSize:parent.fontSize };
            records.push(record);
            parent.node.insertChild(node, parent.node.getChildCount());
            if (style.display === 'none') { node.setDisplay(Yoga.DISPLAY_NONE); return record; }
            const variable = name => {
                for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
                    const value = styleOf(ancestor).getPropertyValue(name);
                    if (value) return value;
                }
                return '';
            };
            const context = { viewport, fontSize:parent.fontSize, rootFontSize, variable, reference:parent.width };
            record.fontSize = resolveLength(style.fontSize, { ...context, reference:parent.fontSize }) ?? parent.fontSize;
            if (el === window.document.documentElement) rootFontSize = record.fontSize;
            context.fontSize = record.fontSize; context.rootFontSize = rootFontSize;
            function length(value, reference) {
                // An explicitly indefinite height must stay unresolved; only
                // omitted references (e.g. padding) default to containing width.
                if (arguments.length < 2) reference = parent.width;
                const result = resolveLength(value, { ...context, reference });
                if (value && !['auto', 'normal', 'none', 'initial', 'inherit', 'unset'].includes(value)
                    && result === undefined) note('unsupported-length-or-unresolved-expression');
                return layoutUnit(result);
            }
            record.flex = style.display === 'flex' || style.display === 'inline-flex';
            record.column = !record.flex || ['column', 'column-reverse'].includes(style.flexDirection);
            const display = style.display || 'block';
            if (!['block', 'flex', 'inline-flex'].includes(display)) note('non-block-flex-layout-is-approximated');
            node.setFlexDirection(record.flex ? (directionMap[style.flexDirection] ?? Yoga.FLEX_DIRECTION_ROW) : Yoga.FLEX_DIRECTION_COLUMN);
            node.setFlexShrink(style.flexShrink ? Number(style.flexShrink) : parent.flex ? 1 : 0);
            if (style.flexGrow) node.setFlexGrow(Number(style.flexGrow));
            if (style.flexBasis && style.flexBasis !== 'auto') {
                const basis = length(style.flexBasis, parent.column ? parent.height : parent.width);
                if (basis !== undefined) node.setFlexBasis(basis);
                // Keep Yoga's deferred percentage handling when no definite
                // main-axis reference is available; do not fabricate zero.
                else if (style.flexBasis.endsWith('%')) node.setFlexBasisPercent(parseFloat(style.flexBasis));
            }
            if (record.flex) {
                if (alignMap[style.alignItems] !== undefined) node.setAlignItems(alignMap[style.alignItems]);
                if (alignMap[style.alignContent] !== undefined) node.setAlignContent(alignMap[style.alignContent]);
                if (justifyMap[style.justifyContent] !== undefined) node.setJustifyContent(justifyMap[style.justifyContent]);
                node.setFlexWrap(style.flexWrap === 'wrap' ? Yoga.WRAP_WRAP : style.flexWrap === 'wrap-reverse' ? Yoga.WRAP_WRAP_REVERSE : Yoga.WRAP_NO_WRAP);
                const rowGap = length(style.rowGap || style.gap), columnGap = length(style.columnGap || style.gap);
                if (rowGap !== undefined) node.setGap(Yoga.GUTTER_ROW, rowGap);
                if (columnGap !== undefined) node.setGap(Yoga.GUTTER_COLUMN, columnGap);
            } else note('block-flow-uses-non-collapsing-yoga-column');
            if (alignMap[style.alignSelf] !== undefined) node.setAlignSelf(alignMap[style.alignSelf]);
            const position = style.position || 'static';
            node.setPositionType(position === 'absolute' || position === 'fixed' ? Yoga.POSITION_TYPE_ABSOLUTE
                : position === 'relative' ? Yoga.POSITION_TYPE_RELATIVE : Yoga.POSITION_TYPE_STATIC);
            if (position === 'fixed') note('fixed-position-containing-block-is-approximated');
            const padding = {}, border = {}, margin = {};
            for (const [side, edge] of sides) {
                const lower = side.toLowerCase();
                padding[side] = Math.max(0, length(style[`padding${side}`]) ?? 0);
                border[side] = Math.max(0, length(style[`border${side}Width`]) ?? 0);
                margin[side] = length(style[`margin${side}`]) ?? 0;
                node.setPadding(edge, padding[side]); node.setBorder(edge, border[side]);
                if (style[`margin${side}`] === 'auto') node.setMarginAuto(edge);
                else node.setMargin(edge, margin[side]);
                const value = style[lower];
                if (value && value !== 'auto') {
                    const offset = length(value, side === 'Top' || side === 'Bottom' ? parent.height : parent.width);
                    if (offset !== undefined) node.setPosition(edge, offset);
                    else if (value.endsWith('%')) node.setPositionPercent(edge, parseFloat(value));
                }
            }
            const vertical = /^(vertical|sideways)/.test(style.writingMode);
            if (vertical) note('vertical-writing-flow-is-approximated');
            const widthValue = (vertical ? style.blockSize : style.inlineSize) || style.width;
            const heightValue = (vertical ? style.inlineSize : style.blockSize) || style.height;
            const extraX = padding.Left + padding.Right + border.Left + border.Right;
            const extraY = padding.Top + padding.Bottom + border.Top + border.Bottom;
            const contentBox = style.boxSizing !== 'border-box';
            function dimension(axis, value, reference, extra) {
                if (!value || value === 'auto') return undefined;
                // Resolve percentages against the (iteratively measured) used
                // containing size before converting to layout units, just like
                // calc(). Indefinite references remain unresolved/auto.
                const pixels = length(value, reference);
                if (pixels !== undefined) node[`set${axis}`](Math.max(0, pixels) + (contentBox ? extra : 0));
                return pixels;
            }
            const width = dimension('Width', widthValue, parent.width, extraX);
            const height = dimension('Height', heightValue, parent.height, extraY);
            record.width = width === undefined ? Math.max(0, (parent.width ?? viewport.width) - extraX - margin.Left - margin.Right)
                : Math.max(0, width - (contentBox ? 0 : extraX));
            record.height = height === undefined ? undefined : Math.max(0, height - (contentBox ? 0 : extraY));
            record.extraX = extraX; record.extraY = extraY;
            const measured = measuredSizes.get(el);
            if (measured) {
                record.width = measured.width;
                // An auto block height is not made definite just because Yoga
                // produced a used height in an earlier pass.
                if (record.height !== undefined) record.height = measured.height;
            }
            for (const axis of ['Width', 'Height']) for (const bound of ['Min', 'Max']) {
                const key = bound.toLowerCase() + axis;
                const value = style[key];
                if (!value || value === 'none' || value === 'auto') continue;
                const pixels = length(value, axis === 'Width' ? parent.width : parent.height);
                if (pixels !== undefined) node[`set${bound}${axis}`](Math.max(0, pixels) + (contentBox ? axis === 'Width' ? extraX : extraY : 0));
            }
            if (style.transform && style.transform !== 'none') note('transforms-are-not-applied');
            if (Array.from(el.childNodes).some(child => child.nodeType === 3 && child.textContent.trim())
                && (width === undefined || height === undefined)) note('intrinsic-text-measurement-is-not-implemented');
            for (const child of el.children) build(child, record);
            return record;
        }

        try {
            // Resolve expressions against used containing sizes after flex and
            // min/max constraints. A bounded fixed point avoids stale width
            // guesses without introducing unbounded percentage-layout loops.
            for (let pass = 0; pass < 8; pass++) {
                root = Yoga.Node.create(config);
                root.setWidth(layoutUnit(viewport.width)); root.setHeight(layoutUnit(viewport.height));
                root.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
                records = [];
                rootRecord = { node:root, parent:null, width:layoutUnit(viewport.width), height:layoutUnit(viewport.height), fontSize:16, flex:false };
                rootFontSize = 16;
                build(window.document.documentElement, rootRecord);
                root.calculateLayout(viewport.width, viewport.height, Yoga.DIRECTION_LTR);
                const nextSizes = new WeakMap();
                let stable = true;
                for (const record of records) {
                    const size = { width:Math.max(0, layoutUnit(record.node.getComputedWidth()) - (record.extraX || 0)),
                        height:Math.max(0, layoutUnit(record.node.getComputedHeight()) - (record.extraY || 0)) };
                    const previous = measuredSizes.get(record.element);
                    if (!previous || Math.abs(previous.width - size.width) > 0.0001
                        || Math.abs(previous.height - size.height) > 0.0001) stable = false;
                    nextSizes.set(record.element, size);
                }
                measuredSizes = nextSizes;
                if (stable) break;
                if (pass === 7) { note('layout-did-not-converge'); break; }
                root.freeRecursive(); root = null;
            }
            const target = records.find(record => record.element === element || record.element.isSameNode(element));
            if (!target) throw new Error('Element is outside the supported document layout tree');
            let x = 0, y = 0;
            for (let record = target; record; record = record.parent) {
                x += layoutUnit(record.node.getComputedLeft()); y += layoutUnit(record.node.getComputedTop());
            }
            x -= Number(window.scrollX) || 0; y -= Number(window.scrollY) || 0;
            const rect = new window.DOMRect(x, y, layoutUnit(target.node.getComputedWidth()), layoutUnit(target.node.getComputedHeight()));
            return rect;
        } finally { if (root) root.freeRecursive(); }
    }

    function getBoundingClientRect() { return measure(this); }
    Object.defineProperty(window.Element.prototype, 'getBoundingClientRect', { ...original, value:getBoundingClientRect });
    function close() { controller.dispose(); return originalClose.call(window); }
    const controller = {
        measure,
        getDiagnostics: () => diagnostics.slice(),
        dispose() {
            if (disposed) return;
            disposed = true;
            if (window.Element.prototype.getBoundingClientRect === getBoundingClientRect) {
                Object.defineProperty(window.Element.prototype, 'getBoundingClientRect', original);
            }
            if (window.close === close) window.close = originalClose;
            config.free(); installed.delete(window);
        },
    };
    window.close = close;
    installed.set(window, controller);
    return controller;
}

module.exports = { installYogaLayout };
