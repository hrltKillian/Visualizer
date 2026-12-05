import { describe, expect, it } from 'vitest';
import {
  CURVE_IDS,
  type FeatureTimeline,
  HIT_IDS,
  type OnsetList,
  type TrackStats,
} from '../analysis/types.ts';
import { createRng } from '../core/rng.ts';
import { createDemoTrack } from './demoTimeline.ts';
import {
  autoProfile,
  BASE_PROFILE,
  detectProfileId,
  PROFILES,
  resolveProfile,
} from './profiles.ts';
import { PULSE_IDS } from './sources.ts';

const DEMO = createDemoTrack().timeline;

const ROCK_STATS: TrackStats = {
  duration: 60,
  bpm: 120,
  beatConfidence: 0.7,
  onsetRate: { kick: 1.5, snare: 1, hat: 4 },
  dynamicRangeDb: 14,
  bassRatio: 0.3,
  meanLevel: 0.4,
  fluxMean: 0.3,
};

function statsWith(patch: Partial<TrackStats>): TrackStats {
  return { ...ROCK_STATS, ...patch };
}

/** `count` random-strength onsets spread evenly over `durationS`. */
function denseOnsets(seed: number, durationS: number, count: number): OnsetList {
  const rng = createRng(seed);
  return {
    times: Float64Array.from({ length: count }, (_, i) => (i * durationS) / count),
    strengths: Float32Array.from({ length: count }, () => 0.05 + 0.95 * rng.next()),
  };
}

function timelineWith(stats: TrackStats, onsets: Partial<FeatureTimeline['onsets']> = {}) {
  return { ...DEMO, duration: stats.duration, stats, onsets: { ...DEMO.onsets, ...onsets } };
}

const accepted = (list: OnsetList, threshold: number): number =>
  list.strengths.filter((s) => s >= threshold).length;

describe('profiles', () => {
  it('are complete Records with sane values', () => {
    for (const profile of [BASE_PROFILE, ...Object.values(PROFILES)]) {
      expect(Object.keys(profile.onsetThreshold).sort()).toEqual([...HIT_IDS].sort());
      expect(Object.keys(profile.envelopes).sort()).toEqual([...CURVE_IDS, 'spectrum'].sort());
      expect(Object.keys(profile.pulseDecay).sort()).toEqual([...PULSE_IDS].sort());
      for (const { attack, release } of Object.values(profile.envelopes)) {
        expect(attack).toBeGreaterThanOrEqual(0);
        expect(release).toBeGreaterThan(0);
      }
      for (const tau of Object.values(profile.pulseDecay)) expect(tau).toBeGreaterThan(0);
      expect(profile.reactivity).toBeGreaterThan(0);
    }
    for (const [id, profile] of Object.entries(PROFILES)) expect(profile.id).toBe(id);
  });

  it('apply their overrides on top of the base (plan §6.4)', () => {
    const { electronic, hiphop, rockpop, calm } = PROFILES;
    expect(electronic.envelopes.bass).toEqual({ attack: 0.005, release: 0.12 });
    expect(electronic.envelopes.spectrum).toEqual({ attack: 0.008, release: 0.14 });
    expect(electronic.pulseDecay.kick).toBe(0.18);
    expect(electronic.onsetThreshold).toEqual({ kick: 0.2, snare: 0.25, hat: 0.3 });
    expect(electronic.envelopes.mid).toEqual(BASE_PROFILE.envelopes.mid);

    expect(hiphop.envelopes.bass).toEqual({ attack: 0.008, release: 0.18 });
    expect(hiphop.pulseDecay.kick).toBe(0.22);
    expect(hiphop.onsetThreshold).toEqual({ ...BASE_PROFILE.onsetThreshold, snare: 0.2 });

    expect(rockpop.envelopes.bass).toEqual({ attack: 0.012, release: 0.22 });
    expect(rockpop.pulseDecay).toEqual(BASE_PROFILE.pulseDecay);
    expect(rockpop.onsetThreshold).toEqual({ kick: 0.25, snare: 0.18, hat: 0.35 });
    expect(rockpop.reactivity).toBe(0.9);

    expect(calm.envelopes.bass).toEqual({ attack: 0.08, release: 0.6 });
    expect(calm.pulseDecay.kick).toBe(0.4);
    expect(calm.onsetThreshold).toEqual({ kick: 0.45, snare: 0.45, hat: 0.5 });
    expect(calm.reactivity).toBe(0.6);
  });
});

describe('detectProfileId', () => {
  it('reads sparse, quiet, low-novelty tracks as calm', () => {
    const stats = statsWith({
      onsetRate: { kick: 0.3, snare: 0.2, hat: 1 },
      bpm: 80,
      fluxMean: 0.1,
    });
    expect(detectProfileId(stats)).toBe('calm');
    expect(detectProfileId({ ...stats, bpm: 120, dynamicRangeDb: 8 })).toBe('calm');
    expect(detectProfileId({ ...stats, fluxMean: 0.5 })).not.toBe('calm');
  });

  it('reads confident four-on-the-floor tracks with heavy bass as electronic', () => {
    const stats = statsWith({
      bpm: 128,
      beatConfidence: 0.9,
      bassRatio: 0.6,
      onsetRate: { kick: 2.1, snare: 1, hat: 4 },
    });
    expect(detectProfileId(stats)).toBe('electronic');
    expect(detectProfileId({ ...stats, beatConfidence: 0.4 })).not.toBe('electronic');
    expect(detectProfileId({ ...stats, onsetRate: { kick: 1, snare: 1, hat: 4 } })).not.toBe(
      'electronic',
    );
    expect(detectProfileId(DEMO.stats)).toBe('electronic');
  });

  it('reads 70–100 BPM (or half-time) bass-heavy tracks as hip-hop', () => {
    const stats = statsWith({ bpm: 90, beatConfidence: 0.5, bassRatio: 0.6 });
    expect(detectProfileId(stats)).toBe('hiphop');
    expect(detectProfileId({ ...stats, bpm: 170 })).toBe('hiphop');
    expect(detectProfileId({ ...stats, bassRatio: 0.3 })).toBe('rockpop');
  });

  it('falls back to rock/pop', () => {
    expect(detectProfileId(ROCK_STATS)).toBe('rockpop');
  });
});

describe('autoProfile', () => {
  it('starts from the detected genre profile and is tagged auto', () => {
    const profile = autoProfile(DEMO);
    expect(profile.id).toBe('auto');
    expect(profile.envelopes).toEqual(PROFILES.electronic.envelopes);
    expect(profile.reactivity).toBe(PROFILES.electronic.reactivity);
    // The demo is already under both caps: nothing to calibrate.
    expect(profile.onsetThreshold).toEqual(PROFILES.electronic.onsetThreshold);
  });

  it('raises the thresholds until kicks <= 1.1 per beat and hats <= 8 per second', () => {
    const durationS = 60;
    const kick = denseOnsets(1, durationS, 10 * durationS);
    const hat = denseOnsets(2, durationS, 20 * durationS);
    const profile = autoProfile(
      timelineWith(statsWith({ duration: durationS, bpm: 120 }), { kick, hat }),
    );
    const maxKicks = Math.floor(1.1 * 2 * durationS);
    expect(profile.onsetThreshold.kick).toBeGreaterThan(PROFILES.rockpop.onsetThreshold.kick);
    expect(accepted(kick, profile.onsetThreshold.kick)).toBeLessThanOrEqual(maxKicks);
    // A quantile, not an over-correction: the cap is reached.
    expect(accepted(kick, profile.onsetThreshold.kick)).toBeGreaterThan(maxKicks - 3);
    expect(accepted(hat, profile.onsetThreshold.hat)).toBeLessThanOrEqual(8 * durationS);
    expect(profile.onsetThreshold.snare).toBe(PROFILES.rockpop.onsetThreshold.snare);
  });

  it('never lets ties through the cap and leaves kicks alone without a tempo', () => {
    const durationS = 10;
    const tied = {
      times: Float64Array.from({ length: 100 }, (_, i) => i / 10),
      strengths: new Float32Array(100).fill(0.8),
    };
    const capped = autoProfile(timelineWith(statsWith({ duration: durationS }), { kick: tied }));
    expect(accepted(tied, capped.onsetThreshold.kick)).toBeLessThanOrEqual(22);
    const noTempo = autoProfile(
      timelineWith(statsWith({ duration: durationS, bpm: 0 }), { kick: tied }),
    );
    expect(noTempo.onsetThreshold.kick).toBe(PROFILES.rockpop.onsetThreshold.kick);
  });
});

describe('resolveProfile', () => {
  it('returns the fixed profiles as is and calibrates auto', () => {
    expect(resolveProfile('calm', DEMO)).toBe(PROFILES.calm);
    expect(resolveProfile('auto', DEMO).id).toBe('auto');
  });
});
