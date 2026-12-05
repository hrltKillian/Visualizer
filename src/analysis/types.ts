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

export interface TrackStats {
  duration: number;
  bpm: number;
  beatConfidence: number;
  /** Accepted onsets per second at default thresholds. */
  onsetRate: Record<HitId, number>;
  dynamicRangeDb: number;
  bassRatio: number;
  meanLevel: number;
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
