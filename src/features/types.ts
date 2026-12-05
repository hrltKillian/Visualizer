// Runtime feature contract: what the sampler gives the engine every frame.
import type { CurveId, HitId, SectionKind } from '../analysis/types.ts';
import type { Tick } from '../core/types.ts';
import type { FeatureId, PulseId } from './sources.ts';

export interface BeatClock {
  /** Index of the last beat <= time. */
  index: number;
  /** 0..1 position inside the current beat. */
  phase: number;
  /** index + phase (continuous beat count). */
  count: number;
  bar: number;
  /** 0..1 position inside the current bar (downbeat heuristic, 4/4). */
  barPhase: number;
  bpm: number;
  /** 0..1; beat-locked effects fade out below ~0.4. */
  confidence: number;
}

/** RESERVED for the Director phase. */
export interface SectionState {
  index: number;
  kind: SectionKind;
  /** 0..1 inside the section. */
  progress: number;
  energy: number;
}

/** ONE preallocated object, mutated in place by the sampler; consumers get it Readonly. */
export interface FeatureFrame {
  time: number;
  dt: number;
  seeked: boolean;
  /** 0..1: curves enveloped by the profile, pulses s·exp(-age/τ), phases as saws. */
  values: Record<FeatureId, number>;
  /** Luminance-safe view: flash-kept pulses, slow curves (attack ≥120 ms, release ≥250 ms), eased phases. */
  safe: Record<FeatureId, number>;
  /** Accepted onset strength in (previous sample time, t], 0 if none or seeked (never re-fires while time is frozen). */
  hits: Record<PulseId, number>;
  safeHits: Record<PulseId, number>;
  /** Last 8 accepted event times (s), -1e3 when empty. */
  recent: Record<PulseId, Float32Array>;
  recentSafe: Record<PulseId, Float32Array>;
  /** BAND_COUNT values 0..1, enveloped. */
  spectrum: Float32Array;
  /** WAVE_SIZE samples -1..1, trigger-stabilised. */
  waveform: Float32Array;
  beat: BeatClock;
  /** RESERVED: null until the Director phase. */
  section: SectionState | null;
}

export const PROFILE_IDS = ['auto', 'electronic', 'hiphop', 'rockpop', 'calm'] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

export interface EnvelopeTimes {
  /** seconds */
  attack: number;
  /** seconds */
  release: number;
}

/** How the music is READ (not how it looks). Concrete profiles are overrides of one base profile. */
export interface Profile {
  id: ProfileId;
  onsetThreshold: Record<HitId, number>;
  envelopes: Record<CurveId | 'spectrum', EnvelopeTimes>;
  /** Pulse decay τ in seconds. */
  pulseDecay: Record<PulseId, number>;
  /** Base reactivity factor (multiplied by settings.reactivity). */
  reactivity: number;
}

export interface FeatureSampler {
  sample(tick: Tick): Readonly<FeatureFrame>;
  /** Re-filters onsets and recomputes the flash schedule; never re-analyses. */
  setProfile(profile: Profile): void;
}
