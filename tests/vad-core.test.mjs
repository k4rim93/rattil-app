import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdaptiveVad, VAD_MAX, VAD_MIN } from '../vad-core.js';
function feed(v, level, hops, noise = 0.0005) {
  let speechHops = 0;
  for (let i = 0; i < hops; i++) { const r = i % 4 === 3 ? noise : level * (0.7 + 0.6 * ((i * 7) % 5) / 4); if (v.update(r)) speechHops++; }
  return speechHops;
}
test('loud mic keeps the old 0.01 threshold', () => {
  const v = createAdaptiveVad(); feed(v, 0.05, 2000);
  assert.equal(v.threshold(), VAD_MAX);
});
test('quiet mic lowers the threshold so speech hops count as speech', () => {
  const v = createAdaptiveVad(); feed(v, 0.0065, 2000);
  assert.ok(v.threshold() < 0.0055 && v.threshold() >= VAD_MIN, String(v.threshold()));
  const speech = feed(v, 0.0065, 400);
  assert.ok(speech >= 250, 'speech hops detected: ' + speech);
});
test('silence never drags the threshold below the floor', () => {
  const v = createAdaptiveVad(); feed(v, 0.0065, 1000); for (let i = 0; i < 20000; i++) v.update(0.0003);
  assert.ok(v.threshold() >= VAD_MIN);
});
test('non-finite input is ignored', () => { const v = createAdaptiveVad(); assert.equal(v.update(NaN), false); });
