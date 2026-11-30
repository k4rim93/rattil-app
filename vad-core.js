// Adaptive speech threshold for the run detector (rescore windows only).
// The old fixed 0.01 RMS threshold sat above most of a quiet raw iPhone mic's speech
// (AGC is off), so runs shrank to ~0.1 s and the acoustic check got slices it could not align.
// The threshold now follows the measured speech level: a fraction of a slow average of the
// loud hops, clamped to [MIN, MAX]. MAX is the old fixed value, so a loud mic behaves exactly as before.
export const VAD_MAX = 0.01, VAD_MIN = 0.003, VAD_FRACTION = 0.6;
export function createAdaptiveVad() {
  let noise = 0.001, speech = VAD_MAX / VAD_FRACTION; // start at the old threshold
  return {
    threshold() { return Math.min(VAD_MAX, Math.max(VAD_MIN, VAD_FRACTION * speech)); },
    // Feed each hop's RMS; returns whether this hop counts as speech under the current threshold.
    update(rms) {
      if (!Number.isFinite(rms)) return false;
      noise = rms < noise ? 0.8 * noise + 0.2 * rms : noise + (rms - noise) * 0.002;
      // Only hops clearly above the noise floor teach the speech level.
      if (rms > Math.max(0.002, 3 * noise)) speech += (rms - speech) * 0.01;
      return rms > this.threshold();
    },
    snapshot() { return { noise, speech, threshold: this.threshold() }; },
  };
}
