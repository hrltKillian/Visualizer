// Track-relative mapping of raw analysis measurements to 0..1: percentiles, audible-percentile
// mapping, symmetric smoothing, the shared-reference spectrum and the held brightness curve.
import { clamp01, invLerp } from '../core/math.ts';
import { AUDIBLE_LEVEL_DB, DB_FLOOR } from './bands.ts';
import { BAND_COUNT } from './types.ts';

/** Width of the visible spectrum window below the shared reference, in dB. */
const SPECTRUM_RANGE_DB = 48;
/** Percentile of all band dB values that maps to the top of the spectrum. */
const SPECTRUM_REF_PERCENTILE = 98;
const BRIGHTNESS_LOW_HZ = 200;
const BRIGHTNESS_HIGH_HZ = 8000;

/** Value at percentile `p` (0..100) of an ascending array, linear between ranks; 0 when empty. */
function percentileOfSorted(sorted: Float64Array, p: number): number {
  if (sorted.length === 0) return 0;
  const rank = (Math.min(Math.max(p, 0), 100) / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.min(lo + 1, sorted.length - 1);
  const a = sorted[lo] as number;
  return a + ((sorted[hi] as number) - a) * (rank - lo);
}

/** Percentile `p` (0..100) of `values`, linearly interpolated between ranks; 0 when empty. */
export function percentile(values: ArrayLike<number>, p: number): number {
  return percentileOfSorted(Float64Array.from(values).sort(), p);
}

/** Which values of a curve map to 0 and 1 (see mapAudiblePercentiles). */
export interface PercentileRange {
  /** Percentile (0..100) of the audible frames that maps to 0. */
  low: number;
  /** Percentile (0..100) of the audible frames that maps to 1. */
  high: number;
  /** The value mapped to 0 is at least this (default −∞): anything below reads 0. */
  floor?: number;
  /** The value mapped to 1 is at least this far above the one mapped to 0 (default 0). */
  minSpan?: number;
}

/**
 * Maps `values` linearly to 0..1 (clamped, new array) against the frames that are audible
 * (levelDb >= AUDIBLE_LEVEL_DB): silence never sets the range, so a silent intro cannot squeeze
 * the music into the top of it, and silent frames (below the range) read 0. `floor` and `minSpan`
 * keep a near-empty or steady measurement from being stretched to full scale. Every value maps to
 * 0 when no frame is audible or the range is empty, never NaN.
 */
export function mapAudiblePercentiles(
  values: ArrayLike<number>,
  levelDb: ArrayLike<number>,
  range: PercentileRange,
): Float32Array {
  const audible = Float64Array.from(values).filter(
    (_, i) => (levelDb[i] as number) >= AUDIBLE_LEVEL_DB,
  );
  if (audible.length === 0) return new Float32Array(values.length);
  const sorted = audible.sort();
  const lo = Math.max(
    percentileOfSorted(sorted, range.low),
    range.floor ?? Number.NEGATIVE_INFINITY,
  );
  const hi = Math.max(percentileOfSorted(sorted, range.high), lo + (range.minSpan ?? 0));
  return Float32Array.from(values, (v) => clamp01(invLerp(lo, hi, v)));
}

/**
 * Centred moving average over 2·radius + 1 frames, in O(n). Near the edges the window shrinks to
 * the frames that exist, so the ends are not pulled towards 0.
 */
export function smoothSymmetric(values: ArrayLike<number>, radiusFrames: number): Float32Array {
  const n = values.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = (prefix[i] as number) + (values[i] as number);
  const r = Math.max(0, Math.floor(radiusFrames));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - r);
    const to = Math.min(n, i + r + 1);
    out[i] = ((prefix[to] as number) - (prefix[from] as number)) / (to - from);
  }
  return out;
}

/**
 * Maps tilted band dB (frames × BAND_COUNT) to 0..1 against ONE reference shared by every band:
 * ref = p98 of all values, v = clamp((dB − (ref − 48)) / 48). A single reference keeps the
 * spectral balance (bass stays louder than air) instead of flattening each band. The window never
 * reaches below DB_FLOOR, so floored (silent) values read 0 even on an all-silent track.
 */
export function normalizeSpectrum(bandDb: Float32Array, frames: number): Float32Array {
  if (bandDb.length !== frames * BAND_COUNT) {
    throw new Error(`bandDb holds ${bandDb.length} values, expected ${frames} × ${BAND_COUNT}`);
  }
  const floor = Math.max(percentile(bandDb, SPECTRUM_REF_PERCENTILE) - SPECTRUM_RANGE_DB, DB_FLOOR);
  return bandDb.map((db) => clamp01((db - floor) / SPECTRUM_RANGE_DB));
}

/**
 * Brightness 0..1 from the spectral centroid on a log scale (200 Hz → 0, 8 kHz → 1). Silent
 * frames (levelDb < AUDIBLE_LEVEL_DB, or no centroid) hold the previous value: their centroid is
 * noise. Leading silence reads 0.
 */
export function brightness(centroidHz: Float32Array, levelDb: Float32Array): Float32Array {
  const out = new Float32Array(centroidHz.length);
  const span = Math.log(BRIGHTNESS_HIGH_HZ / BRIGHTNESS_LOW_HZ);
  let held = 0;
  for (let i = 0; i < out.length; i++) {
    const hz = centroidHz[i] as number;
    if (hz > 0 && (levelDb[i] as number) >= AUDIBLE_LEVEL_DB) {
      held = clamp01(Math.log(hz / BRIGHTNESS_LOW_HZ) / span);
    }
    out[i] = held;
  }
  return out;
}
