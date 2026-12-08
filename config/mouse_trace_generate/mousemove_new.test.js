'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { generateTrace } = require('./mousemove_new');

test('exports generateTrace', () => {
    assert.equal(typeof generateTrace, 'function');
});

test('generateTrace rejects invalid public options before launching Electron', async () => {
    for (const options of [
        { duration:0 }, { duration:8 }, { distance:'invalid' },
        { windowWidth:319 }, { windowWidth:8193 },
        { windowHeight:319 }, { windowHeight:8193 },
        { timeoutMs:999 }, { timeoutMs:60001 },
    ]) {
        await assert.rejects(generateTrace(options), TypeError);
    }
});

test('generateTrace returns validated first and full snapshots', async () => {
    const result = await generateTrace({ duration:1, distance:'near', timeoutMs:12000 });
    assert.equal(result.first.completedClicks, 1);
    assert.equal(result.full.completedClicks, 2);
    assert.deepEqual(
        result.full.timeline.slice(0, result.first.timeline.length),
        result.first.timeline,
    );
});

test('generateTrace preserves the UI random duration and distance defaults', async () => {
    const result = await generateTrace({ timeoutMs:15000 });
    assert.equal(result.first.completedClicks, 1);
    assert.equal(result.full.completedClicks, 2);
});

test('generateTrace honors hidden window bounds and does not write output files', async () => {
    const outputDirectory = path.resolve(__dirname, '../data');
    const snapshot = () => fs.existsSync(outputDirectory)
        ? fs.readdirSync(outputDirectory).map(name => {
            const file = path.join(outputDirectory, name);
            const stat = fs.statSync(file);
            return [name, stat.size, stat.mtimeMs];
        })
        : [];
    const before = snapshot();
    for (const [windowWidth, windowHeight] of [[720, 600], [1400, 900]]) {
        const result = await generateTrace({
            duration:1,
            distance:'far',
            windowWidth,
            windowHeight,
            timeoutMs:12000,
        });
        for (const row of result.full.timeline) {
            assert.ok(Number.isFinite(row.pageX) && row.pageX >= 0 && row.pageX < windowWidth);
            assert.ok(Number.isFinite(row.pageY) && row.pageY >= 0 && row.pageY < windowHeight);
        }
    }
    assert.deepEqual(snapshot(), before);
});

test('generateTrace terminates a slow worker at timeout', async () => {
    await assert.rejects(
        generateTrace({ duration:7, distance:'far', timeoutMs:1000 }),
        /生成轨迹超时/,
    );
});
