// Whole-track statistics the Auto profile reads (features/profiles.ts detectProfileId).
import { AUDIBLE_LEVEL_DB } from './bands.ts';
import { percentile } from './normalize.ts';
import { transientFlux } from './onsets.ts';
import { FLUX_FLOOR } from './stft.ts';
import type { BeatGrid, HitId, OnsetList, SpectralFrames, TrackStats } from './types.ts';
import { DEFAULT_ONSET_THRESHOLDS, HIT_IDS } from './types.ts';

export interface StatsInput {
  duration: number;
  /** Seconds per frame. */
  hop: number;
  frames: Pick<SpectralFrames, 'levelDb' | 'macroDb' | 'flux'>;
  /** The 0..1 track-normalised level curve. */
  level: Float32Array;
  onsets: Readonly<Record<HitId, OnsetList>>;
  beats: BeatGrid;
}

/** TrackStats of one analysed track (definitions in analysis/types.ts). Never NaN. */
export function trackStats(input: StatsInput): TrackStats {
  const { duration, hop, frames, level, onsets, beats } = input;
  const audible = frames.levelDb.filter((db) => db >= AUDIBLE_LEVEL_DB);
  return {
    duration,
    bpm: beats.bpm,
    beatConfidence: beats.confidence,
    onsetRate: rates(onsets, duration),
    dynamicRangeDb: percentile(audible, 95) - percentile(audible, 10),
    bassRatio: bassRatio(frames),
    meanLevel: level.length > 0 ? sum(level) / level.length : 0,
    fluxMean: transientShare(frames.flux, hop),
  };
}

/**
 * Share of the flux that is transient: Σ transientFlux / Σ flux, in 0..1. A ratio of two flux
 * sums, so the compression constant, the bin count and (above the compression knee) the playback
 * gain cancel out. Sustained material only wobbles around its moving mean (≈ 0.05); percussive
 * material is mostly spikes above it (≈ 0.4 and more). The denominator never drops below
 * FLUX_FLOOR per frame: a nearly static track (a clean pad, flux ≈ 0.0004) is not "percussive"
 * because its leakage wobble is a large share of almost nothing.
 */
export function transientShare(flux: Float32Array, hop: number): number {
  const total = Math.max(sum(flux), FLUX_FLOOR * flux.length);
  return total > 0 ? sum(transientFlux(flux, hop)) / total : 0;
}

function rates(
  onsets: Readonly<Record<HitId, OnsetList>>,
  duration: number,
): Record<HitId, number> {
  const out = { kick: 0, snare: 0, hat: 0 };
  if (!(duration > 0)) return out;
  for (const id of HIT_IDS) {
    const threshold = DEFAULT_ONSET_THRESHOLDS[id];
    out[id] = onsets[id].strengths.filter((s) => s >= threshold).length / duration;
  }
  return out;
}

/** Σ bass power / Σ (bass + mid + high) power over the audible frames (0 when none). */
function bassRatio(frames: StatsInput['frames']): number {
  const { levelDb, macroDb } = frames;
  let bass = 0;
  let total = 0;
  for (let i = 0; i < levelDb.length; i++) {
    if ((levelDb[i] as number) < AUDIBLE_LEVEL_DB) continue;
    const b = dbToPower(macroDb.bass[i] as number);
    bass += b;
    total += b + dbToPower(macroDb.mid[i] as number) + dbToPower(macroDb.high[i] as number);
  }
  return total > 0 ? bass / total : 0;
}

function dbToPower(db: number): number {
  return 10 ** (db / 10);
}

function sum(values: Float32Array): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}
