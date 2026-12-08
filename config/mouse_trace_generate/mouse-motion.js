'use strict';

// Geometric test motion, not a statistically calibrated human-behavior model.
function curvedMoves({ start, end, duration, interval, seed, bounds }) {
    let state = seed >>> 0;
    const random = () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    const normal = length ? [-dy / length, dx / length] : [0, 0];
    const side = random() < .5 ? -1 : 1;
    const bend = length * (.10 + .18 * random()) * side;
    const control = (fraction, offset) => start.map((v, axis) =>
        Math.max(1, Math.min(bounds[axis] - 2, v + (end[axis] - v) * fraction + normal[axis] * offset)));
    const c1 = control(.20 + .15 * random(), bend);
    const c2 = control(.65 + .15 * random(), bend * (.15 + .85 * random()));
    const skew = .8 + .45 * random();
    const points = [];
    for (let time = 0; time < duration;) {
        const u = (time / duration) ** skew;
        const p = u * u * u * (10 + u * (-15 + 6 * u));
        const q = 1 - p;
        const xy = start.map((v, a) => Math.round(q*q*q*v + 3*q*q*p*c1[a] + 3*q*p*p*c2[a] + p*p*p*end[a]));
        points.push([time, 'mousemove', ...xy]);
        time += Math.max(1, Math.round(interval * (.85 + .30 * random())));
    }
    points.push([duration, 'mousemove', ...end]);
    return points;
}

function inspectMouseRun(events, plan) {
    const issues = [];
    const types = new Set(['mousemove', 'mousedown', 'mouseup', 'click']);
    const valid = rows => Array.isArray(rows) && rows.length > 0 && rows.length <= 20000
        && rows.every((r, i) => Array.isArray(r) && r.length === 4 && types.has(r[1])
            && [r[0], r[2], r[3]].every(Number.isInteger) && r[0] >= 0
            && r[2] >= 0 && r[3] >= 0 && (!i ? r[0] === 0 : r[0] >= rows[i-1][0]));
    if (!valid(plan) || !valid(events)) return { ok: false, issues: [{ eventIndex: null, reason: '事件格式、数量或时间顺序异常' }] };
    let cursor = 0, matchedMoves = 0;
    const deltas = [];
    const actualMoves = events.filter(r => r[1] === 'mousemove').length;
    const plannedMoves = plan.filter(r => r[1] === 'mousemove').length;
    for (const [index, row] of events.entries()) {
        let match = -1;
        for (let j = cursor; j < plan.length; j++) {
            const p = plan[j];
            if (p[1] === row[1] && Math.abs(p[2] - row[2]) <= 1 && Math.abs(p[3] - row[3]) <= 1) {
                match = j;
                break;
            }
            // Only move records can be coalesced; never skip a click-chain boundary.
            if (p[1] !== 'mousemove') break;
        }
        if (match < 0) {
            issues.push({ eventIndex: index, reason: '额外、乱序或偏离计划的事件' });
            continue;
        }
        if (row[1] === 'mousemove') matchedMoves++;
        deltas.push(row[0] - plan[match][0]);
        cursor = match + 1;
    }
    if (!actualMoves) issues.push({ eventIndex: null, reason: '未收到移动事件' });
    if (plan.slice(cursor).some(r => r[1] !== 'mousemove')) {
        issues.push({ eventIndex: null, reason: '点击链不完整' });
    }
    return { ok: issues.length === 0, issues, plannedMoves, actualMoves,
        coalescedMoves: plannedMoves - matchedMoves,
        timingDeltaMs: deltas.length ? { min: Math.min(...deltas), max: Math.max(...deltas), last: deltas.at(-1) } : null };
}

module.exports = { curvedMoves, inspectMouseRun };
