// Offline analysis contract: what the Worker produces from a whole decoded track.
import type { AppError } from '../../shared/errors.ts';

export const ANALYSIS_RATE = 32000;
export const FFT_SIZE = 2048;
/** 10 ms hop at 32 kHz (see shared/limits.ts ANALYSIS_HOP_S). */
export const HOP = 320;
export const BAND_COUNT = 64;
export const WAVE_SIZE = 512;

export const CURVE_IDS = ['level', 'energy', 'bass', 'mid', 'high', 'brightness', 'flux'] as const;
export const HIT_IDS = ['kick', 'snare', 'hat'] as const;

export type CurveId = (typeof CURVE_IDS)[number];
export type HitId = (typeof HIT_IDS)[number];

/**
 * Onset strength an event needs to count by default: TrackStats.onsetRate counts these, and the
 * base profile starts from them (features/profiles.ts). Profiles filter the stored candidates.
 */
export const DEFAULT_ONSET_THRESHOLDS: Readonly<Record<HitId, number>> = {
  kick: 0.25,
  snare: 0.25,
  hat: 0.3,
};

/** Sorted onset candidates. ALL candidates >= 0.05 are kept; profiles filter them at runtime. */
export interface OnsetList {
  times: Float64Array;
  strengths: Float32Array;
}

export interface BeatGrid {
  /** Beat times in seconds, from a dynamic-programming tracker (follows tempo drift). */
  times: Float64Array;
  bpm: number;
  /** 0..1 */
  confidence: number;
  /** Index (mod 4) of the beat that starts a bar. */
  downbeat: 0 | 1 | 2 | 3;
}

/** Whole-track statistics for the Auto profile (computed by analysis/stats.ts, never NaN). */
export interface TrackStats {
  /** Seconds. */
  duration: number;
  /** BeatGrid.bpm (0 without a beat grid). */
  bpm: number;
  /** BeatGrid.confidence, 0..1. */
  beatConfidence: number;
  /** Candidates with strength >= DEFAULT_ONSET_THRESHOLDS[id], per second of the whole track. */
  onsetRate: Record<HitId, number>;
  /** p95 − p10 of the frame levelDb, audible frames only (>= −70 dBFS); 0 when none. */
  dynamicRangeDb: number;
  /** Σ bass power / Σ (bass + mid + high) power (macroDb, linear power), audible frames, 0..1. */
  bassRatio: number;
  /** Mean of the 0..1 track-normalised level curve. */
  meanLevel: number;
  /**
   * Transient share of the raw flux, 0..1: Σ max(0, flux − its 0.5 s centred mean) / Σ flux, the
   * denominator floored at FLUX_FLOOR per frame (analysis/stft.ts) so that nearly no flux reads as
   * static. A ratio of flux sums, so it is loudness-independent above that floor and on one scale
   * for every track: about 0.001–0.05 for sustained material, 0.25 and more for percussive material.
   */
  fluxMean: number;
}

export const SECTION_KINDS = ['normal', 'build', 'drop', 'break'] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

/** Filled by the Director phase (Phase 9). */
export interface Section {
  start: number;
  end: number;
  kind: SectionKind;
  energy: number;
}

/**
 * What the STFT pass (analysis/stft.ts) hands to normalisation, onsets and beats: raw per-frame
 * measurements before any track-relative mapping. Frame i is centred on i · HOP samples (the
 * signal is zero-padded by FFT_SIZE / 2 on both sides), so frames = floor((samples − 1) / HOP) + 1
 * and frame i describes time i · hop. dB values are floored (never −Infinity or NaN on silence).
 */
export interface SpectralFrames {
  frames: number;
  /** BAND_COUNT + 1 edges in Hz (30 Hz → 16 kHz, log-spaced, every band >= 1 FFT bin). */
  bandEdgesHz: Float32Array;
  /** frames × BAND_COUNT, frame-major: power-mean band level in dB with the +3 dB/octave tilt. */
  bandDb: Float32Array;
  /** Frame RMS level in dB. */
  levelDb: Float32Array;
  /** Macro-band power in dB: bass 30–150 Hz, mid 150–2000 Hz, high 2–16 kHz. */
  macroDb: Readonly<Record<'bass' | 'mid' | 'high', Float32Array>>;
  /** Spectral centroid in Hz (0 on silence). */
  centroidHz: Float32Array;
  /** Mean positive log-magnitude rise per bin over 30 Hz–16 kHz (nats per bin, novelty), >= 0. */
  flux: Float32Array;
  /** The same mean per bin over each detector band (kick 40–120 Hz, snare 1–4 kHz, hat 7–16 kHz), >= 0. */
  detectorFlux: Readonly<Record<HitId, Float32Array>>;
}

export interface FeatureTimeline {
  version: 1;
  /** seconds per frame */
  hop: number;
  frames: number;
  duration: number;
  /** BAND_COUNT + 1 edges; every band is at least one FFT bin wide. */
  bandEdgesHz: Float32Array;
  /** frames × BAND_COUNT, frame-major, 0..1 against one shared reference. */
  spectrum: Float32Array;
  /** 0..1, track-relative. */
  curves: Readonly<Record<CurveId, Float32Array>>;
  onsets: Readonly<Record<HitId, OnsetList>>;
  beats: BeatGrid;
  stats: TrackStats;
  /** RESERVED: null until the Director phase. */
  sections: readonly Section[] | null;
}

/** Messages posted by analyze.worker.ts. The mono buffer is transferred back for the waveform. */
export type AnalyzeMessage =
  | { type: 'progress'; ratio: number }
  | { type: 'done'; timeline: FeatureTimeline; mono: Float32Array }
  | { type: 'error'; error: AppError };
