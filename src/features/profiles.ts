// How the music is READ (envelope times, onset thresholds, pulse decays). Every concrete profile
// is a set of overrides on ONE complete base, so no Record ever has a hole (plan §6.4).
import type { CurveId, FeatureTimeline, HitId, TrackStats } from '../analysis/types.ts';
import { DEFAULT_ONSET_THRESHOLDS } from '../analysis/types.ts';
import type { PulseId } from './sources.ts';
import type { EnvelopeTimes, Profile, ProfileId } from './types.ts';

export type GenreProfileId = Exclude<ProfileId, 'auto'>;

type ProfileValues = Omit<Profile, 'id'>;

interface ProfileOverrides {
  onsetThreshold?: Partial<Record<HitId, number>>;
  envelopes?: Partial<Record<CurveId | 'spectrum', EnvelopeTimes>>;
  pulseDecay?: Partial<Record<PulseId, number>>;
  reactivity?: number;
}

function ms(attack: number, release: number): EnvelopeTimes {
  return { attack: attack / 1000, release: release / 1000 };
}

/** The complete base every profile overrides (rock/pop uses most of it as is). */
export const BASE_PROFILE: Readonly<ProfileValues> = {
  onsetThreshold: DEFAULT_ONSET_THRESHOLDS,
  envelopes: {
    level: ms(15, 250),
    // The analysis already smooths energy over 2 s: this only removes the last ripples.
    energy: ms(250, 600),
    bass: ms(10, 150),
    mid: ms(15, 200),
    high: ms(5, 100),
    brightness: ms(250, 250),
    // Instant attack: flux is a novelty spike, its rise is the information.
    flux: ms(0, 100),
    spectrum: ms(10, 150),
  },
  pulseDecay: { kick: 0.2, snare: 0.12, hat: 0.06, beat: 0.15 },
  reactivity: 1,
};

function withOverrides(id: ProfileId, overrides: ProfileOverrides): Profile {
  return {
    id,
    onsetThreshold: { ...BASE_PROFILE.onsetThreshold, ...overrides.onsetThreshold },
    envelopes: { ...BASE_PROFILE.envelopes, ...overrides.envelopes },
    pulseDecay: { ...BASE_PROFILE.pulseDecay, ...overrides.pulseDecay },
    reactivity: overrides.reactivity ?? BASE_PROFILE.reactivity,
  };
}

// Calm music breathes: every fast curve gets the same slow follower.
const CALM_ENVELOPE = ms(80, 600);

export const PROFILES: Readonly<Record<GenreProfileId, Profile>> = {
  electronic: withOverrides('electronic', {
    onsetThreshold: { kick: 0.2 },
    envelopes: { bass: ms(5, 120), spectrum: ms(8, 140) },
    pulseDecay: { kick: 0.18 },
  }),
  hiphop: withOverrides('hiphop', {
    onsetThreshold: { snare: 0.2 },
    envelopes: { bass: ms(8, 180) },
    pulseDecay: { kick: 0.22 },
  }),
  rockpop: withOverrides('rockpop', {
    onsetThreshold: { snare: 0.18, hat: 0.35 },
    envelopes: { bass: ms(12, 220) },
    reactivity: 0.9,
  }),
  calm: withOverrides('calm', {
    onsetThreshold: { kick: 0.45, snare: 0.45, hat: 0.5 },
    envelopes: {
      level: CALM_ENVELOPE,
      bass: CALM_ENVELOPE,
      mid: CALM_ENVELOPE,
      high: CALM_ENVELOPE,
      spectrum: CALM_ENVELOPE,
    },
    pulseDecay: { kick: 0.4 },
    reactivity: 0.6,
  }),
};

// Auto rules. bassRatio is the share of power in 30–150 Hz (0..1); fluxMean is the transient
// share of the raw flux (0..1, analysis/stats.ts); onsetRate counts onsets accepted at the base
// thresholds.
const CALM_MAX_KICK_RATE = 0.8;
const CALM_MAX_DYNAMIC_RANGE_DB = 12;
const CALM_MAX_BPM = 95;
/**
 * Calm material only wobbles around its moving mean (fluxMean ≈ 0.02–0.05: noise, sustained pads
 * over a noise floor; ≈ 0.001 for a clean digital pad, whose flux stays under FLUX_FLOOR);
 * percussive material is mostly spikes (synthetic drum loops ≈ 0.47, sparse click tracks ≈ 0.25).
 * 0.12 sits between, nearer the calm side. Guarded by analysis/stats.test.ts and, end to end, by
 * analysis/analyzeTrack.test.ts (pad → calm, 128 BPM drum loop → electronic).
 */
export const CALM_MAX_FLUX_MEAN = 0.12;
const ELECTRONIC_MIN_CONFIDENCE = 0.6;
const HIGH_BASS_RATIO = 0.45;
/** Four-on-the-floor: one kick per beat, give or take 25 %. */
const KICK_PER_BEAT_TOLERANCE = 0.25;
const HIPHOP_MIN_BPM = 70;
const HIPHOP_MAX_BPM = 100;
// Calibration caps (plan §6.4).
const MAX_KICKS_PER_BEAT = 1.1;
const MAX_HATS_PER_S = 8;
/** Lifts a calibrated threshold just above the strongest rejected strength. */
const THRESHOLD_EPSILON = 1e-6;

/** The genre profile Auto starts from, read from the track statistics alone (no AI). */
export function detectProfileId(stats: TrackStats): GenreProfileId {
  const beatRate = stats.bpm / 60;
  const kickRate = stats.onsetRate.kick;
  const highBass = stats.bassRatio >= HIGH_BASS_RATIO;
  const quiet = stats.dynamicRangeDb < CALM_MAX_DYNAMIC_RANGE_DB || stats.bpm < CALM_MAX_BPM;
  if (kickRate < CALM_MAX_KICK_RATE && quiet && stats.fluxMean < CALM_MAX_FLUX_MEAN) return 'calm';
  const fourOnTheFloor = Math.abs(kickRate - beatRate) <= KICK_PER_BEAT_TOLERANCE * beatRate;
  if (stats.beatConfidence > ELECTRONIC_MIN_CONFIDENCE && highBass && fourOnTheFloor) {
    return 'electronic';
  }
  if (highBass && (isHipHopTempo(stats.bpm) || isHipHopTempo(stats.bpm / 2))) return 'hiphop';
  return 'rockpop';
}

function isHipHopTempo(bpm: number): boolean {
  return bpm >= HIPHOP_MIN_BPM && bpm <= HIPHOP_MAX_BPM;
}

/**
 * Auto = the detected genre profile with thresholds raised (never lowered) so that accepted kicks
 * stay <= 1.1 per beat and hats <= 8 per second: busy tracks do not turn into constant pulsing.
 */
export function autoProfile(timeline: FeatureTimeline): Profile {
  const base = PROFILES[detectProfileId(timeline.stats)];
  const { bpm } = timeline.stats;
  const { kick, hat } = timeline.onsets;
  const threshold = base.onsetThreshold;
  const maxKicks = Math.floor(((MAX_KICKS_PER_BEAT * bpm) / 60) * timeline.duration);
  return {
    ...base,
    id: 'auto',
    onsetThreshold: {
      ...threshold,
      // Without a tempo there is no kick budget to calibrate against.
      kick: bpm > 0 ? capThreshold(kick.strengths, threshold.kick, maxKicks) : threshold.kick,
      hat: capThreshold(
        hat.strengths,
        threshold.hat,
        Math.floor(MAX_HATS_PER_S * timeline.duration),
      ),
    },
  };
}

/** Lowest threshold >= `threshold` accepting at most `maxCount` strengths (a quantile). */
function capThreshold(strengths: Float32Array, threshold: number, maxCount: number): number {
  const accepted = strengths.filter((s) => s >= threshold).sort();
  if (accepted.length <= maxCount) return threshold;
  // Strictly above the strongest rejected strength, so ties never let more than maxCount through.
  return (accepted[accepted.length - maxCount - 1] as number) + THRESHOLD_EPSILON;
}

export function resolveProfile(id: ProfileId, timeline: FeatureTimeline): Profile {
  return id === 'auto' ? autoProfile(timeline) : PROFILES[id];
}
