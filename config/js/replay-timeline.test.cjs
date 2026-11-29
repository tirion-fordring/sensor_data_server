'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { playReplayTimeline } = require('./replay-timeline.cjs');

test('pointerdown and mousedown run before the scheduler can flush timers', async () => {
    let fallbackPending = false;
    let extraSensorCount = 0;
    const calls = [];

    await playReplayTimeline([
        { offset: 0, type: 'pointerdown' },
        { offset: 4, type: 'mousedown' },
    ], {
        origin: 0,
        now: () => 0,
        wait: async () => {
            if (fallbackPending) extraSensorCount++;
        },
        dispatch(event) {
            calls.push(event.type);
            if (event.type === 'pointerdown') fallbackPending = true;
            if (event.type === 'mousedown') fallbackPending = false;
        },
    });

    assert.deepEqual(calls, ['pointerdown', 'mousedown']);
    assert.equal(extraSensorCount, 0);
});

test('pointerup mouseup and click run as one synchronous release group', async () => {
    const turns = [];
    let currentTurn = [];
    let time = 0;

    await playReplayTimeline([
        { offset: 100, type: 'pointerup' },
        { offset: 106, type: 'mouseup' },
        { offset: 108, type: 'click' },
    ], {
        origin: 0,
        now: () => time,
        wait: async milliseconds => {
            if (currentTurn.length) turns.push(currentTurn.splice(0));
            time += milliseconds;
        },
        dispatch(event) {
            currentTurn.push(event.type);
        },
    });
    if (currentTurn.length) turns.push(currentTurn);

    assert.deepEqual(turns, [[
        'pointerup', 'mouseup', 'click',
    ]]);
});

test('standalone mouse button events are rejected instead of silently changing order', async () => {
    await assert.rejects(
        playReplayTimeline([
            { offset: 0, type: 'mousedown' },
        ], {
            origin: 0,
            now: () => 0,
            wait: async () => {},
            dispatch() {},
        }),
        /mousedown must immediately follow pointerdown/
    );
});
