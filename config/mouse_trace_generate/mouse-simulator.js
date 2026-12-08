'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { curvedMoves, inspectMouseRun } = require('./mouse-motion');

const TYPES = new Set(['mousemove', 'mousedown', 'mouseup', 'click']);

function integer(value, name, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new TypeError(`${name} 必须是 ${min}～${max} 的整数`);
    }
    return value;
}

function createMousePlan({ start, end, duration = 800, interval = 16, pause = 120, hold = 80,
    model = 'linear', seed = randomInt(2 ** 32), bounds = [100002, 100002] } = {}) {
    for (const [name, point] of [['起点', start], ['终点', end]]) {
        if (!Array.isArray(point) || point.length !== 2) throw new TypeError(`${name} 必须是 [x, y]`);
        point.forEach(value => integer(value, name, 0, 100000));
    }
    integer(duration, '移动时长', 16, 30000);
    integer(interval, '采样间隔', 8, 1000);
    integer(pause, '点击前停顿', 0, 10000);
    integer(hold, '按住时长', 1, 5000);
    if (!['linear', 'curved'].includes(model)) throw new TypeError('路径模式应为 linear 或 curved');
    integer(seed, '随机种子', 0, 2 ** 32 - 1);
    if (!Array.isArray(bounds) || bounds.length !== 2) throw new TypeError('画布边界应为 [width, height]');
    bounds.forEach(v => integer(v, '画布边界', 3, 100002));
    if ([start,end].some(p => p.some((v,a) => v > bounds[a]-2))) throw new TypeError('坐标超出画布边界');
    if (model === 'curved' && [start,end].some(p => p.some(v => v < 1))) throw new TypeError('曲线路径坐标应位于画布内部');
    if (model === 'curved') {
        return [...curvedMoves({ start, end, duration, interval, seed, bounds }),
            [duration + pause, 'mousedown', ...end],
            [duration + pause + hold, 'mouseup', ...end],
            [duration + pause + hold, 'click', ...end]];
    }
    const plan = [];
    // Deterministic test input: smooth interpolation, not a human-behavior model.
    for (let time = 0; time < duration; time += interval) {
        const t = time / duration;
        const eased = t * t * (3 - 2 * t);
        plan.push([time, 'mousemove', ...start.map((value, axis) =>
            Math.round(value + (end[axis] - value) * eased))]);
    }
    plan.push([duration, 'mousemove', ...end]);
    plan.push([duration + pause, 'mousedown', ...end]);
    plan.push([duration + pause + hold, 'mouseup', ...end]);
    plan.push([duration + pause + hold, 'click', ...end]);
    return plan;
}

function validateMouseEvents(events) {
    if (!Array.isArray(events) || !events.length || events.length > 20000) {
        throw new TypeError('事件列表长度应为 1～20000');
    }
    let previous = 0;
    for (const row of events) {
        if (!Array.isArray(row) || row.length !== 4 || !TYPES.has(row[1])) {
            throw new TypeError('事件格式应为 [offset, type, x, y]');
        }
        integer(row[0], '时间偏移', 0, 3600000);
        integer(row[2], 'X 坐标', 0, 100000);
        integer(row[3], 'Y 坐标', 0, 100000);
        if (row[0] < previous) throw new TypeError('事件时间应按顺序递增');
        previous = row[0];
    }
    if (events[0][0] !== 0) throw new TypeError('第一条事件的时间偏移应为 0');
    return events;
}

async function playMousePlan(plan, send, {
    signal, now = () => performance.now(), wait = ms => sleep(ms, undefined, { signal }),
} = {}) {
    validateMouseEvents(plan);
    const started = now();
    let pressed = null;
    try {
        for (const row of plan) {
            signal?.throwIfAborted();
            // Chromium generates click from down/up. Sending it again would duplicate it.
            if (row[1] === 'click') continue;
            const delay = row[0] - (now() - started);
            if (delay > 0) await wait(delay);
            signal?.throwIfAborted();
            if (row[1] === 'mousedown') pressed = row.slice(2);
            await send(row);
            if (row[1] === 'mouseup') pressed = null;
        }
        signal?.throwIfAborted();
    } finally {
        if (pressed) await send([Math.max(0, Math.round(now() - started)), 'mouseup', ...pressed]);
    }
}

async function writeJsonBatch(entries) {
    const id = randomUUID();
    const files = entries.map(([file, data]) => ({
        file, data, temporary: `${file}.${id}.tmp`, backup: `${file}.${id}.bak`,
        backedUp: false, installed: false,
    }));
    const cleanup = async paths => {
        const warnings = [];
        for (const file of paths) {
            try { await fs.rm(file, { force: true }); }
            catch (error) { warnings.push({ path: file, message: error.message }); }
        }
        return warnings;
    };
    let failure;
    // Stage everything first. Roll back all outputs if any replacement fails.
    // This handles reported I/O failures, not power loss/process termination.
    try {
        for (const item of files) {
            await fs.writeFile(item.temporary, JSON.stringify(item.data, null, 4) + '\n');
        }
        for (const item of files) {
            let existing;
            try { existing = await fs.lstat(item.file); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            if (existing) {
                if (!existing.isFile()) throw new Error(`输出路径不是普通文件：${item.file}`);
                await fs.rename(item.file, item.backup);
                item.backedUp = true;
            }
        }
        for (const item of files) {
            await fs.rename(item.temporary, item.file);
            item.installed = true;
        }
    } catch (error) {
        const failures = [];
        for (const item of [...files].reverse()) {
            try {
                if (item.installed) await fs.rm(item.file, { force: true });
                if (item.backedUp) await fs.rename(item.backup, item.file);
            } catch (failure) { failures.push(failure); }
        }
        if (failures.length) {
            // Keep remaining backups for recovery rather than deleting old data.
            failure = new AggregateError([error, ...failures], '导出失败且回滚未完成，请保留目录中的 .bak 文件');
        } else failure = error;
    }
    const temporaryWarnings = await cleanup(files.map(item => item.temporary));
    if (failure) {
        // Cleanup diagnostics supplement, never replace, the original commit/rollback error.
        if (temporaryWarnings.length) failure.cleanupErrors = temporaryWarnings;
        throw failure;
    }
    // All outputs are installed. A cleanup failure is not a failed commit or grounds for rollback.
    const backupWarnings = await cleanup(files.filter(item => item.backedUp).map(item => item.backup));
    return { cleanupWarnings: [...temporaryWarnings, ...backupWarnings] };
}

async function saveMouseRun(directory, events, plan, report) {
    validateMouseEvents(events);
    validateMouseEvents(plan);
    const paths = {
        eventsPath: path.join(directory, 'mouseevents.json'),
        movesPath: path.join(directory, 'mousemove-generated.json'),
        planPath: path.join(directory, 'mouseevents.plan.json'),
    };
    if (report) paths.reportPath = path.join(directory, 'mouseevents.report.json');
    await fs.mkdir(directory, { recursive: true });
    await writeJsonBatch([
        [paths.planPath, plan],
        [paths.movesPath, events.filter(row => row[1] === 'mousemove')
            .map(([time, , x, y]) => [time, x, y])],
        [paths.eventsPath, events],
        ...(report ? [[paths.reportPath, report]] : []),
    ]);
    return paths;
}

async function saveMouseAttempt(directory, { events, plan, model, seed, cancelled = false, error = null }) {
    const report = { ...inspectMouseRun(events, plan), model, seed, cancelled, error };
    if (cancelled || error) report.ok = false;
    let saved;
    if (report.ok) saved = await saveMouseRun(directory, events, plan, report);
    else {
        await fs.mkdir(directory, { recursive: true });
        const diagnosticPath = path.join(directory, `mouseevents.failed.${randomUUID()}.json`);
        await writeJsonBatch([[diagnosticPath, { events, plan, report }]]);
        saved = { diagnosticPath };
    }
    return { report, saved };
}

module.exports = { createMousePlan, validateMouseEvents, playMousePlan, saveMouseRun, saveMouseAttempt, writeJsonBatch };
