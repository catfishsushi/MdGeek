import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animations, cycleDuration, poseAtTime } from './src/clippy-motion.ts';

test('idle sway keeps the base still and blinks briefly', () => {
  assert.ok(poseAtTime(1500).bend > 0);
  assert.ok(poseAtTime(4500).bend < 0);
  for (let t = 0; t < 60_000; t += 33) {
    assert.equal(poseAtTime(t).shape, undefined);
    assert.ok(Math.abs(poseAtTime(t).bend) < 0.1);
  }
  assert.deepEqual([3000, 3200, 3400].map(t => poseAtTime(t).blink), [0, 1, 0]);
});

test('the loose end waves twice then rests', () => {
  for (const start of [8000, 38_000]) {
    const poses = [0, 550, 850, 1150, 1450, 2000].map(ms => poseAtTime(start + ms));
    assert.deepEqual(poses.map(p => p.lift > 0), [false, true, true, true, true, false]);
    assert.ok(poses[1].tip > poses[2].tip && poses[3].tip > poses[4].tip);
    assert.equal(poses.at(-1).tip, 0);
  }
});

test('Idle runs for a minute before each gallery animation, including after wraparound', () => {
  let elapsed = 0;
  assert.equal(animations.length, 18);
  for (const clip of animations) {
    for (const time of [0, 390, 30_000, 59_999]) {
      assert.deepEqual(Object.keys(poseAtTime(elapsed + time)), ['bend', 'blink', 'tip', 'lift']);
    }
    elapsed += 60_000;
    for (const time of [0, clip.duration / 2, clip.duration - 1]) {
      assert.deepEqual(poseAtTime(elapsed + time), { ...clip.pose(time / 100), path: clip.path });
    }
    elapsed += clip.duration;
  }
  assert.equal(elapsed, cycleDuration);
  assert.deepEqual(poseAtTime(elapsed), poseAtTime(0));
});
