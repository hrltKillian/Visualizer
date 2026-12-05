// Stateless reads of the precomputed timeline at any time: frame i holds the analysis at i·hop.
import type { FeatureTimeline, OnsetList } from '../analysis/types.ts';
import { BAND_COUNT } from '../analysis/types.ts';
import { lastIndexAtOrBefore, lerp } from '../core/math.ts';

/** Fractional frame index of time `t`, clamped to [0, frames − 1] (the ends hold their value). */
function framePosition(frames: number, hop: number, t: number): number {
  return Math.min(Math.max(t / hop, 0), frames - 1);
}

/** Linear interpolation of a per-frame curve at `t` (seconds); an empty curve reads 0. */
export function curveAt(curve: Float32Array, hop: number, t: number): number {
  if (curve.length === 0) return 0;
  const position = framePosition(curve.length, hop, t);
  const i0 = Math.floor(position);
  const i1 = Math.min(i0 + 1, curve.length - 1);
  return lerp(curve[i0] as number, curve[i1] as number, position - i0);
}

/** Writes the BAND_COUNT spectrum bands at `t` into `out`, interpolated between frames. */
export function spectrumAt(timeline: FeatureTimeline, t: number, out: Float32Array): void {
  const { frames, spectrum } = timeline;
  if (frames === 0) {
    out.fill(0);
    return;
  }
  const position = framePosition(frames, timeline.hop, t);
  const i0 = Math.floor(position);
  const row0 = i0 * BAND_COUNT;
  const row1 = Math.min(i0 + 1, frames - 1) * BAND_COUNT;
  const f = position - i0;
  for (let b = 0; b < BAND_COUNT; b++) {
    out[b] = lerp(spectrum[row0 + b] as number, spectrum[row1 + b] as number, f);
  }
}

/**
 * Analytic pulse of the last event <= `t`: strength·exp(−age/τ). 0 before the first event. Being
 * a pure function of `t`, it is exact after a seek and identical live and in export.
 */
export function pulseAt(list: OnsetList, t: number, tau: number): number {
  const last = lastIndexAtOrBefore(list.times, t);
  if (last < 0) return 0;
  return (list.strengths[last] as number) * Math.exp(-(t - (list.times[last] as number)) / tau);
}
