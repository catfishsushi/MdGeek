import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voiceWave } from './src/voice-wave.ts';

test('steady fan noise stays flat before and during speech', () => {
  const update = voiceWave();
  for (let i = 0; i < 40; i++) {
    assert.ok(update(900 + (i % 5) * 180).every(h => h === 0));
  }
  for (let i = 0; i < 24; i++) {
    const bars = update(10500);
    assert.ok(bars.slice(0, 40).every(h => h === 0));
    assert.ok(bars.at(-1) >= 12);
  }
});

test('immediate and sustained speech stays visible, then scrolls away', () => {
  const update = voiceWave();
  for (let i = 0; i < 100; i++) assert.ok(update(8000).at(-1) > 0);
  for (let i = 0; i < 70; i++) update(0);
  assert.deepEqual(update(0), Array(64).fill(0));
  assert.equal(update(32768).at(-1), 25);
});

test('quiet sustained speech remains visible without changing earlier bars', () => {
  const update = voiceWave();
  for (let i = 0; i < 40; i++) update(900);
  const first = update(2100).at(-1);
  for (let i = 0; i < 62; i++) assert.ok(update(2100).at(-1) >= 3);
  const bars = update(2100);
  assert.ok(bars.at(-1) >= 3);
  assert.equal(bars[0], first);
});

test('brief dips taper off and pauses return to a flat line', () => {
  const update = voiceWave();
  const loud = update(10000).at(-1);
  const dip = update(1000).at(-1);
  assert.ok(dip > 0 && dip < loud);
  for (let i = 0; i < 6; i++) update(1000);
  assert.equal(update(1000).at(-1), 0);
});
