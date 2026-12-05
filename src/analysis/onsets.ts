// Onset candidates per detector: a band's log-flux becomes a novelty envelope (detrended, rectified,
// scaled), then non-causal librosa-style peak picking keeps every candidate >= 0.05.
import { clamp01 } from '../core/math.ts';
import { percentile, smoothSymmetric } from './normalize.ts';
import { FLUX_FLOOR } from './stft.ts';
import type { HitId, OnsetList } from './types.ts';

/** Weakest candidate stored: profiles only ever filter the list upwards, at runtime. */
export const MIN_ONSET_STRENGTH = 0.05;

/** Minimum gap after a kept peak, per detector (seconds). */
export const ONSET_WAIT_S: Readonly<Record<HitId, number>> = { kick: 0.12, snare: 0.1, hat: 0.06 };

/** Width of the centred moving mean removed from the flux (seconds). */
const DETREND_WINDOW_S = 0.5;
/** A peak is the maximum within ± this (seconds). */
const PEAK_MAX_S = 0.03;
/** A peak must exceed the mean within ± this (seconds) by PEAK_DELTA. */
const PEAK_AVG_S = 0.1;
/** librosa's default delta, on an envelope whose p95 is 1. */
const PEAK_DELTA = 0.07;
/** Kicks need some low end at their frame: the track-normalised bass curve must exceed this. */
const KICK_MIN_BASS = 0.25;
const ENVELOPE_PERCENTILE = 95;

/** The part of the flux that rises above its 0.5 s centred moving mean (>= 0, flux units). */
export function transientFlux(flux: Float32Array, hop: number): Float32Array {
  const trend = smoothSymmetric(flux, Math.round(DETREND_WINDOW_S / 2 / hop));
  return flux.map((v, i) => Math.max(0, v - (trend[i] as number)));
}

/**
 * Novelty envelope of one flux curve: its transient part divided by a scale, so the envelope's
 * p95 sits near 1 on busy material. The scale is the p95 of the NON-ZERO transient frames (a
 * sparse click track would otherwise have a p95 of 0), floored at the mean flux: on stationary
 * material (noise, sustained pads) the residual wobble is small against the flux itself and must
 * stay small instead of being stretched to full scale. Also floored at FLUX_FLOOR, so the leakage
 * wobble of a near-empty band (a clean pad in the kick band) stays near zero. Unclamped (>= 0); all-zero input stays zero.
 */
export function onsetEnvelope(flux: Float32Array, hop: number): Float32Array {
  const transient = transientFlux(flux, hop);
  const scale = Math.max(
    percentile(
      transient.filter((v) => v > 0),
      ENVELOPE_PERCENTILE,
    ),
    mean(flux),
    FLUX_FLOOR,
  );
  return transient.map((v) => v / scale);
}

/**
 * Non-causal peak picking on an onset envelope: frame i is kept when it is the maximum within
 * ±30 ms, exceeds the mean within ±100 ms by PEAK_DELTA, is >= MIN_ONSET_STRENGTH and comes at
 * least ONSET_WAIT_S[id] after the previous kept peak. Kicks also need the 0..1 track-normalised
 * `bass` curve above 0.25 somewhere in [i, i + 30 ms]: the novelty peaks while the hit is still
 * entering the analysis window, so its low end shows a frame or two later (reading bass[i] alone
 * dropped kicks whose sweep was half-cancelled by a held bass note). Strengths are the envelope
 * values clamped to 0..1.
 */
export function pickOnsets(
  envelope: Float32Array,
  hop: number,
  id: HitId,
  bass: Float32Array,
): OnsetList {
  const maxHalf = Math.round(PEAK_MAX_S / hop);
  const wait = Math.round(ONSET_WAIT_S[id] / hop);
  const localMean = smoothSymmetric(envelope, Math.round(PEAK_AVG_S / hop));
  const frames: number[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < envelope.length; i++) {
    const v = envelope[i] as number;
    if (v < MIN_ONSET_STRENGTH || v < (localMean[i] as number) + PEAK_DELTA) continue;
    if (i - last < wait || !isLocalMax(envelope, i, maxHalf)) continue;
    // A gated frame is not kept, so it never blocks a later kick through `wait`.
    if (id === 'kick' && !(maxAhead(bass, i, maxHalf) > KICK_MIN_BASS)) continue;
    frames.push(i);
    last = i;
  }
  return {
    times: Float64Array.from(frames, (i) => i * hop),
    strengths: Float32Array.from(frames, (i) => clamp01(envelope[i] as number)),
  };
}

function isLocalMax(values: Float32Array, i: number, half: number): boolean {
  const v = values[i] as number;
  const hi = Math.min(values.length - 1, i + half);
  for (let j = Math.max(0, i - half); j <= hi; j++) if ((values[j] as number) > v) return false;
  return true;
}

/** Largest of values[i ..= i + ahead] that exist (0 when none). */
function maxAhead(values: Float32Array, i: number, ahead: number): number {
  let max = 0;
  for (let j = i; j <= Math.min(values.length - 1, i + ahead); j++) {
    max = Math.max(max, values[j] as number);
  }
  return max;
}

function mean(values: Float32Array): number {
  let sum = 0;
  for (const v of values) sum += v;
  return values.length > 0 ? sum / values.length : 0;
}
