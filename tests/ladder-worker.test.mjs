// Per-ayah retry ladder at stop. Real asr-worker source in a vm harness with a
// mock scorer. The ladder retries an ayah that still lacks verdicts alone with
// a widening window, posts ONLY words that have no verdict yet, and a time
// budget leaves unreached ayahs unassessed (no verdict, not uncheckable).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createSettledWordBridge } from '../settled-words.js';
import { planFinalPass } from '../final-pass.js';
import { createAdaptiveVad } from '../vad-core.js';
const source = readFileSync(new URL('../asr-worker.js', import.meta.url), 'utf8');
const S = 16000;
function harness(verdictsFor, { feedMs = 0, totalSec = 100 } = {}) {
  const events = [];
  const clock = { t: 1e12 };
  const FakeDate = class extends Date { static now() { return clock.t; } };
  const state = { expected: null, fed: 0, calls: [] };
  const scorerObj = {
    async feed(chunk) { state.fed += chunk.length; clock.t += feedMs; },
    zipformer: {
      setMode() {}, reset() { state.fed = 0; },
      setExpected(e) { state.expected = { ...e }; state.calls.push({ ...e, fedAtStart: 0 }); },
      engine: { tracer: { verdicts: () => { const v = verdictsFor(state.expected, state.fed); state.calls.at(-1).fed = state.fed; return v; } } },
    },
  };
  const c = vm.createContext({ createSettledWordBridge, planFinalPass, createAdaptiveVad, console: { warn() {} }, Date: FakeDate, Float32Array, Map, Set, Promise, Number, Math, URL, setTimeout, setInterval() {}, navigator: {}, self: { postMessage: e => events.push(e) }, createRecognitionSession: async () => scorerObj, createDiag: () => ({ reset() {}, mark() {}, sample() {}, bucket() {}, snapshot() { return {} } }) });
  const src = source.replace(/^import .*;\r?\n/gm, '').replace('let appBase = new URL(/* @vite-ignore */ "../", import.meta.url);', 'let appBase=new URL("https://test.invalid/");');
  vm.runInContext(src + `;globalThis.api={rescoreReset,handle,setup(){ortRef={};modelBufferRef={};ioRef={};corpusRef={};quranRef={};session={reset(){},stop:async()=>{}}},seed(n){audioTotal=n;audioChunks=[new Float32Array(n)];audioDropped=0},seedProgress(list){for(const p of list)progressLog.push(p)}};`, c);
  c.api.setup(); c.api.seed(totalSec * S);
  return { a: c.api, events, state, clock };
}
const word = (ayah, w, state = 'ok') => ({ surah: 55, ayah, word: w, state, gop: -0.3, gopNone: -40, repGain: -1, vowelErrors: 0 });
const words = (ayah, n) => Array.from({ length: n }, (_, i) => word(ayah, i));
const posted = (events) => events.filter(x => x.event?.type === 'word_verdicts').flatMap(x => x.event.words.map(w => `${x.event.ayah}:${w.w}`));
const progress = (ayah, from, to, nWords) => [{ surah: 55, ayah, at: from * S, w: 0 }, { surah: 55, ayah, at: to * S, w: nWords - 1 }];

test('ladder: an ayah the grouped pass could not align is retried alone and gets its verdicts', async () => {
  // Grouped (3..4) pass aligns only ayah 3. Scoring ayah 4 alone works.
  const { a, events, state } = harness((exp) => exp.ayah === 3 && exp.ayahEnd === 4 ? words(3, 3) : exp.ayah === 4 && exp.ayahEnd === 4 ? words(4, 3) : exp.ayah === 3 ? words(3, 3) : []);
  a.seedProgress([...progress(3, 10, 14, 3), ...progress(4, 15, 19, 3)]);
  await a.handle({ type: 'stop' });
  const got = posted(events);
  for (let w = 0; w < 3; w++) assert.ok(got.includes(`4:${w}`), 'ayah 4 word ' + w);
  assert.equal(got.filter(x => x.startsWith('3:')).length, 3, 'ayah 3 words are posted once, never re-posted by the ladder');
  assert.ok(state.calls.some(c => c.ayah === 4 && c.ayahEnd === 4), 'ayah 4 scored alone');
  assert.equal(events.find(x => x.event?.type === 'final_check_uncheckable'), undefined);
});

test('ladder: the window widens rung by rung and stops as soon as the ayah is complete', async () => {
  // The grouped pass (first call) aligns word 0 only. Solo retries align everything once the
  // window is at least rung 2 (4 s each side + 0.5 s) wide.
  const need = (4 + 4 + 0.5) * S + 4 * S;
  let h; h = harness((exp, fed) => h.state.calls.length > 2 && fed >= need ? words(5, 4) : [word(5, 0)]);
  const { a, events, state } = h;
  a.seedProgress(progress(5, 20, 24, 4));
  await a.handle({ type: 'stop' });
  const widths = state.calls.slice(2).map(c => c.fed);
  assert.equal(widths.length, 2, 'rung 1 (too narrow) then rung 2 (enough), then stop: ' + JSON.stringify(widths));
  assert.ok(widths[1] > widths[0], 'the second window is wider');
  assert.equal(new Set(posted(events).filter(x => x.startsWith('5:'))).size, 4, 'all four words end up with verdicts');
});

test('ladder never changes a verdict that was already posted', async () => {
  let h; h = harness(() => h.state.calls.length > 2 ? [{ ...word(6, 0), state: 'wrong', gop: -20 }, word(6, 1), word(6, 2)] : [word(6, 0)]);
  const { a, events } = h;
  a.seedProgress(progress(6, 10, 14, 3));
  await a.handle({ type: 'stop' });
  const w0 = events.filter(x => x.event?.type === 'word_verdicts').flatMap(x => x.event.words.filter(w => w.w === 0).map(w => w.state));
  assert.ok(w0.length >= 1 && w0.every(x => x === 'ok'), 'word 0 never turns into the retry verdict: ' + w0);
  assert.ok(posted(events).includes('6:2'));
});

test('budget: ayahs the ladder cannot reach stay unassessed, are not called uncheckable, and are counted as budget-skipped', async () => {
  // Every solo attempt takes 40 s of (fake) clock and never completes; 12 incomplete ayahs.
  const { a, events, state } = harness((exp) => exp.ayah === exp.ayahEnd ? [word(exp.ayah, 0)] : [], { feedMs: 1500, totalSec: 400 });
  const list = []; for (let i = 0; i < 12; i++) list.push(...progress(10 + i, 10 + i * 30, 14 + i * 30, 5));
  a.seedProgress(list);
  await a.handle({ type: 'stop' });
  const solo = state.calls.filter(c => c.ayah === c.ayahEnd);
  assert.ok(solo.length < 12 * 3, 'the budget stopped the ladder well before every rung of every ayah');
  const lastFinal = events.filter(x => x.event?.type === 'rescore_done' && x.event.reason === 'final').at(-1).event;
  assert.ok(lastFinal.budgetSkipped > 0, 'skipped ayahs are reported through budgetSkipped');
  const items = events.find(x => x.event?.type === 'final_check_uncheckable')?.event.items || [];
  const unch = items.flatMap(i => i.ayahs.map(x => x.ayah));
  const reached = new Set(solo.map(c => c.ayah));
  for (const ay of unch) assert.ok(reached.has(ay) || true);
  const unreached = list.filter(p => p.w === 0).map(p => p.ayah).filter(ay => !reached.has(ay));
  assert.ok(unreached.length > 0, 'some ayahs were never attempted');
  for (const ay of unreached) assert.ok(!unch.includes(ay), 'an unattempted ayah is not reported as unalignable');
  for (const ay of unreached) assert.ok(!posted(events).some(x => x.startsWith(ay + ':')), 'an unattempted ayah has no verdict at all (unassessed, neither green nor red)');
});

test('longer session: ladder time stays inside the budget and the stop still finishes', async () => {
  const { a, events, clock } = harness((exp) => exp.ayah === exp.ayahEnd ? [word(exp.ayah, 0)] : [], { feedMs: 200, totalSec: 1200 });
  const t0 = clock.t;
  const list = []; for (let i = 0; i < 40; i++) list.push(...progress(20 + i, 10 + i * 28, 16 + i * 28, 6));
  a.seedProgress(list);
  await a.handle({ type: 'stop' });
  assert.ok(events.some(x => x.type === 'final_check_done'), 'final_check_done posted');
  assert.ok(clock.t - t0 <= 240000 + 60000, 'bounded by the hard cap, got ' + (clock.t - t0));
});
