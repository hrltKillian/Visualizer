// The whole offline analysis of one decoded track: STFT → track-relative curves and spectrum →
// onsets → beat grid → stats, assembled into the FeatureTimeline the runtime sampler reads.
import { AUDIBLE_LEVEL_DB } from './bands.ts';
import { beatGrid } from './beats.ts';
import {
  brightness,
  mapAudiblePercentiles,
  normalizeSpectrum,
  type PercentileRange,
  percentile,
  smoothSymmetric,
} from './normalize.ts';
import { onsetEnvelope, pickOnsets } from './onsets.ts';
import { trackStats } from './stats.ts';
import { FLUX_FLOOR, runStft } from './stft.ts';
import type { CurveId, FeatureTimeline, HitId, OnsetList, SpectralFrames } from './types.ts';
import { ANALYSIS_RATE, HIT_IDS, HOP } from './types.ts';

/** Share of the progress bar the STFT covers: it is about 80 % of the analysis time. */
const STFT_PROGRESS = 0.8;
/** Fast curves map these percentiles of the audible frames to 0 and 1: robust to a few outliers. */
const CURVE_LOW_P = 5;
const CURVE_HIGH_P = 98;
/**
 * dB curves read 0 more than this below the track's loud level (its audible p98), like the
 * spectrum's 48 dB window: a band holding only leakage or a noise floor (−90 dB under a −13 dB
 * tone) stays at 0 instead of flickering at full scale, while content 20–40 dB down keeps a range.
 */
const DB_WINDOW = 48;
/**
 * Least range of a dB curve: a steady tone wobbles by hundredths of a dB, which a bare percentile
 * mapping stretches into full-scale flicker. 12 dB still lets a pad's 8 dB swell reach two thirds
 * of the scale.
 */
const MIN_SPAN_DB = 12;
/** Energy is a slow intensity curve: 2 s centred average, then its own p10 → 0, p95 → 1. */
const ENERGY_WINDOW_S = 2;
const ENERGY_LOW_P = 10;
const ENERGY_HIGH_P = 95;
/**
 * Log-flux novelty peaks about 1.5 hops BEFORE the event it detects: with centred 64 ms frames,
 * the biggest log rise comes as the event enters the window, not when it reaches the centre
 * (measured on clicks, noise bursts and drum hits: 10–20 ms early). Onset and beat times are
 * moved later by this constant so they land on the audible attack (±5 ms instead of −20..−10).
 */
const NOVELTY_LEAD_S = 0.015;

/**
 * Analyses a whole mono track (ANALYSIS_RATE Hz). Pure and deterministic; `onProgress` receives
 * the done ratio, ending at exactly 1. Every curve and the spectrum are finite and within 0..1;
 * frame i describes time i · hop.
 */
export function analyzeTrack(
  mono: Float32Array,
  sampleRate: number,
  onProgress?: (ratio: number) => void,
): FeatureTimeline {
  const frames = runStft(mono, sampleRate, (ratio) => onProgress?.(ratio * STFT_PROGRESS));
  const hop = HOP / ANALYSIS_RATE;
  const duration = mono.length / sampleRate;
  const curves = trackCurves(frames, hop);
  const spectrum = normalizeSpectrum(frames.bandDb, frames.frames);

  const envelopes = {} as Record<HitId, Float32Array>;
  const onsets = {} as Record<HitId, OnsetList>;
  for (const id of HIT_IDS) {
    envelopes[id] = onsetEnvelope(frames.detectorFlux[id], hop);
    onsets[id] = pickOnsets(envelopes[id], hop, id, curves.bass);
  }
  const bands = [...HIT_IDS.map((id) => envelopes[id]), onsetEnvelope(frames.flux, hop)];
  const beats = beatGrid(bands, hop, onsets.kick, curves.bass);
  const stats = trackStats({ duration, hop, frames, level: curves.level, onsets, beats });
  for (const times of [...HIT_IDS.map((id) => onsets[id].times), beats.times]) {
    delay(times, NOVELTY_LEAD_S, duration);
  }
  onProgress?.(1);

  return {
    version: 1,
    hop,
    frames: frames.frames,
    duration,
    bandEdgesHz: frames.bandEdgesHz,
    spectrum,
    curves,
    onsets,
    beats,
    stats,
    sections: null,
  };
}

/** The seven 0..1 track-relative curves of the timeline. */
function trackCurves(frames: SpectralFrames, hop: number): Record<CurveId, Float32Array> {
  const { levelDb, macroDb } = frames;
  const map = (values: Float32Array, range: PercentileRange): Float32Array =>
    mapAudiblePercentiles(values, levelDb, range);
  const loudDb = percentile(
    levelDb.filter((db) => db >= AUDIBLE_LEVEL_DB),
    CURVE_HIGH_P,
  );
  const dbRange = {
    low: CURVE_LOW_P,
    high: CURVE_HIGH_P,
    floor: loudDb - DB_WINDOW,
    minSpan: MIN_SPAN_DB,
  };
  const level = map(levelDb, dbRange);
  const bass = map(macroDb.bass, dbRange);
  const loudness = level.map((v, i) => 0.5 * v + 0.5 * (bass[i] as number));
  const smoothed = smoothSymmetric(loudness, Math.round(ENERGY_WINDOW_S / 2 / hop));
  return {
    level,
    energy: map(smoothed, { low: ENERGY_LOW_P, high: ENERGY_HIGH_P }),
    bass,
    mid: map(macroDb.mid, dbRange),
    high: map(macroDb.high, dbRange),
    brightness: brightness(frames.centroidHz, levelDb),
    // Flux is in nats per bin, not dB: below FLUX_FLOOR its wobble is measurement noise.
    flux: map(frames.flux, { low: CURVE_LOW_P, high: CURVE_HIGH_P, minSpan: FLUX_FLOOR }),
  };
}

/** Moves `times` later by `by` seconds in place, never past `end` (order is kept). */
function delay(times: Float64Array, by: number, end: number): void {
  for (let i = 0; i < times.length; i++) times[i] = Math.min((times[i] as number) + by, end);
}
