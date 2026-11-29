'use strict';

function replayGroups(rows) {
    if (!Array.isArray(rows)) throw new TypeError('replay rows must be an array');

    const groups = [];
    for (let index = 0; index < rows.length;) {
        const event = rows[index];
        if (!event || !Number.isFinite(event.offset) || typeof event.type !== 'string') {
            throw new TypeError(`invalid replay event at index ${index}`);
        }

        if (event.type === 'pointerdown') {
            const mousedown = rows[index + 1];
            if (!mousedown || mousedown.type !== 'mousedown') {
                throw new Error('mousedown must immediately follow pointerdown');
            }
            groups.push([event, mousedown]);
            index += 2;
            continue;
        }

        if (event.type === 'pointerup') {
            const mouseup = rows[index + 1];
            const click = rows[index + 2];
            if (!mouseup || mouseup.type !== 'mouseup'
                || !click || click.type !== 'click') {
                throw new Error('mouseup and click must immediately follow pointerup');
            }
            groups.push([event, mouseup, click]);
            index += 3;
            continue;
        }

        if (event.type === 'mousedown') {
            throw new Error('mousedown must immediately follow pointerdown');
        }
        if (event.type === 'mouseup' || event.type === 'click') {
            throw new Error('mouseup and click must immediately follow pointerup');
        }

        groups.push([event]);
        index++;
    }
    return groups;
}

async function playReplayTimeline(rows, { origin, now, wait, dispatch }) {
    if (!Number.isFinite(origin) || typeof now !== 'function'
        || typeof wait !== 'function' || typeof dispatch !== 'function') {
        throw new TypeError('invalid replay scheduler');
    }

    for (const group of replayGroups(rows)) {
        const offset = group[0].offset;
        while (true) {
            const remaining = origin + offset - now();
            if (remaining <= 0) break;
            await wait(remaining);
        }

        // Browser compatibility events from one physical input are dispatched
        // in one task. Do not await or run timers between members of the group.
        for (const event of group) dispatch(event);
    }
}

module.exports = { replayGroups, playReplayTimeline };
