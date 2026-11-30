import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSessionSummary } from '../mistake-core.js';
const w = (i, status = 'error') => ({ key: `12:11:${i}`, surah: 12, ayah: 11, index: i, text: 'w' + i, status });
test('omission flags are possible (yellow); substitution stays wrong (red)', () => {
  const s = buildSessionSummary({ words: [w(0), w(1)], verdicts: {
    '12:11:0': { state: 'skipped', gop: -8, gopNone: -5, repGain: 0, vowelErrors: 0 },
    '12:11:1': { state: 'wrong', gop: -9, gopNone: -12, repGain: 0, vowelErrors: 0 } } });
  assert.equal(s.tiers.possible, 1); assert.equal(s.tiers.red, 1);
  assert.equal(s.tiers.byKey['12:11:0'], 'possible'); assert.equal(s.tiers.byKey['12:11:1'], 'wrong');
  assert.equal(s.counts.wrong, 2);
});
test('words the reader marked correct are not mistakes', () => {
  const s = buildSessionSummary({ userCleared: ['12:11:0'], words: [w(0), w(1)], verdicts: {
    '12:11:0': { state: 'skipped', gop: -8, gopNone: -5 }, '12:11:1': { state: 'wrong', gop: -9, gopNone: -12 } } });
  assert.equal(s.tiers.userCleared, 1); assert.equal(s.counts.wrong, 1); assert.equal(s.mistakes.length, 1);
});
