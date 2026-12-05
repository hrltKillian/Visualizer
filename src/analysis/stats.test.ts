import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng.ts';
import { CALM_MAX_FLUX_MEAN } from '../features/profiles.ts';
import { AUDIBLE_LEVEL_DB } from './bands.ts';
import { type StatsInput, trackStats, transientShare } from './stats.ts';
import type { BeatGrid, OnsetList } from './types.ts';

const HOP = 0.01;
const FRAMES = 6000;

/** Stationary flux: 1 ± 5 % (the variation runStft gives for a noise floor). */
function noiseBed(seed: number): Float32Array {
  const rng = createRng(seed);
  return Float32Array.from({ length: FRAMES }, () => 1 + 0.05 * Math.sqrt(12) * (rng.next() - 0.5));
}

/** A pad: a smooth half-second bump at every chord change (every 4 s) over the noise bed. */
function padFlux(seed: number): Float32Array {
  const flux = noiseBed(seed);
  for (let start = 0; start < FRAMES; start += 400) {
    for (let k = 0; k < 50; k++)
      flux[start + k] = (flux[start + k] as number) + 0.5 * Math.sin((Math.PI * k) / 50);
  }
  return flux;
}

/** Decaying 3-frame spikes of `height` every `every` frames. */
function addHits(flux: Float32Array, every: number, height: number): Float32Array {
  for (let start = 0; start < FRAMES; start += every) {
    [1, 0.5, 0.25].forEach((v, k) => {
      if (start + k < FRAMES) flux[start + k] = (flux[start + k] as number) + height * v;
    });
  }
  return flux;
}

function onsetList(strengths: number[]): OnsetList {
  return {
    times: Float64Array.from(strengths, (_, i) => i * 0.1),
    strengths: Float32Array.from(strengths),
  };
}

const GRID: BeatGrid = { times: Float64Array.of(0, 0.5), bpm: 120, confidence: 0.8, downbeat: 1 };

function input(patch: Partial<StatsInput> = {}): StatsInput {
  const frames = 4;
  return {
    duration: 2,
    hop: HOP,
    frames: {
      levelDb: Float32Array.of(-100, -20, -10, -30),
      macroDb: {
        bass: Float32Array.of(-100, -20, -10, -30),
        mid: Float32Array.of(-100, -20, -10, -30),
        high: Float32Array.of(-100, -100, -100, -100),
      },
      flux: new Float32Array(frames),
    },
    level: Float32Array.of(0, 0.5, 1, 0.3),
    onsets: {
      kick: onsetList([0.05, 0.25, 0.9]),
      snare: onsetList([0.1, 0.24]),
      hat: onsetList([0.3, 0.31, 0.29, 1]),
    },
    beats: GRID,
    ...patch,
  };
}

describe('transientShare', () => {
  it('is 0 on silence and on constant flux, and bounded by 1', () => {
    expect(transientShare(new Float32Array(FRAMES), HOP)).toBe(0);
    expect(transientShare(new Float32Array(FRAMES).fill(3), HOP)).toBe(0);
    const clicks = new Float32Array(FRAMES);
    for (let i = 0; i < FRAMES; i += 100) clicks[i] = 100;
    const share = transientShare(clicks, HOP);
    expect(share).toBeGreaterThan(0.9);
    expect(share).toBeLessThanOrEqual(1);
  });

  it('reads almost no flux (below FLUX_FLOOR per frame) as nearly static', () => {
    const clicks = new Float32Array(FRAMES);
    for (let i = 0; i < FRAMES; i += 100) clicks[i] = 0.1;
    expect(transientShare(clicks, HOP)).toBeLessThan(0.01);
  });

  it('does not depend on the flux scale above FLUX_FLOOR (loudness, compression, bin count)', () => {
    const flux = addHits(padFlux(1), 50, 6);
    expect(
      transientShare(
        flux.map((v) => v * 250),
        HOP,
      ),
    ).toBeCloseTo(transientShare(flux, HOP), 5);
  });

  it('puts sustained material under the calm threshold and percussive material over it', () => {
    const pad = padFlux(2);
    // Kicks and snares every 0.5 s (6× the bed), hats on the eighths (1.5×).
    const drums = addHits(addHits(padFlux(2), 50, 6), 25, 1.5);
    expect(transientShare(pad, HOP)).toBeLessThan(CALM_MAX_FLUX_MEAN / 2);
    expect(transientShare(drums, HOP)).toBeGreaterThan(CALM_MAX_FLUX_MEAN * 1.5);
  });
});

describe('trackStats', () => {
  it('reads every field from its definition', () => {
    const stats = trackStats(input());
    expect(stats.duration).toBe(2);
    expect(stats.bpm).toBe(120);
    expect(stats.beatConfidence).toBe(0.8);
    expect(stats.onsetRate).toEqual({ kick: 1, snare: 0, hat: 1.5 });
    // Audible levels −20, −10, −30 (the −100 frame is gated out).
    expect(AUDIBLE_LEVEL_DB).toBe(-70);
    expect(stats.dynamicRangeDb).toBeCloseTo(-11 - -28, 4);
    // Equal bass and mid power, no high: half of the power is bass.
    expect(stats.bassRatio).toBeCloseTo(0.5, 6);
    expect(stats.meanLevel).toBeCloseTo(0.45, 6);
    expect(stats.fluxMean).toBe(0);
  });

  it('measures the bass share in power, not dB', () => {
    const base = input();
    const stats = trackStats(
      input({
        frames: {
          ...base.frames,
          macroDb: {
            bass: Float32Array.of(-100, -10, -10, -10),
            mid: Float32Array.of(-100, -20, -20, -20),
            high: Float32Array.of(-100, -20, -20, -20),
          },
        },
      }),
    );
    expect(stats.bassRatio).toBeCloseTo(1 / 1.2, 6);
  });

  it('is all zeros on silence, never NaN', () => {
    const silent = new Float32Array(100).fill(-100);
    const empty: OnsetList = { times: new Float64Array(0), strengths: new Float32Array(0) };
    const stats = trackStats({
      duration: 0,
      hop: HOP,
      frames: {
        levelDb: silent,
        macroDb: { bass: silent, mid: silent, high: silent },
        flux: new Float32Array(100),
      },
      level: new Float32Array(100),
      onsets: { kick: empty, snare: empty, hat: empty },
      beats: { times: new Float64Array(0), bpm: 0, confidence: 0, downbeat: 0 },
    });
    expect(stats).toEqual({
      duration: 0,
      bpm: 0,
      beatConfidence: 0,
      onsetRate: { kick: 0, snare: 0, hat: 0 },
      dynamicRangeDb: 0,
      bassRatio: 0,
      meanLevel: 0,
      fluxMean: 0,
    });
  });
});
