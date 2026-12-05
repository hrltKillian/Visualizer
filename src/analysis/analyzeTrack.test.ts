import { describe, expect, it } from 'vitest';
import { CALM_MAX_FLUX_MEAN, detectProfileId } from '../features/profiles.ts';
import { analyzeTrack } from './analyzeTrack.ts';
import {
  beatTimes,
  clickTrack,
  concat,
  drumLoop,
  drumLoopEvents,
  mix,
  noiseBursts,
  pad,
  rampTimes,
  silence,
  sine,
  tempoRamp,
  whiteNoise,
} from './fixtures/signals.ts';
import { percentile } from './normalize.ts';
import { MIN_ONSET_STRENGTH } from './onsets.ts';
import type { FeatureTimeline, HitId } from './types.ts';
import {
  ANALYSIS_RATE,
  BAND_COUNT,
  CURVE_IDS,
  DEFAULT_ONSET_THRESHOLDS,
  HIT_IDS,
  HOP,
} from './types.ts';

const analyze = (mono: Float32Array): FeatureTimeline => analyzeTrack(mono, ANALYSIS_RATE);

/** Distance from `t` to the nearest of `refs` (seconds). */
function nearest(t: number, refs: readonly number[]): number {
  return Math.min(...refs.map((r) => Math.abs(r - t)));
}

/**
 * The events after t = 0: flux is 0 while the analysis window still reaches before the track
 * (stft.ts), so a hit on the very first sample (the playback start) is not reported.
 */
function afterStart(times: readonly number[]): number[] {
  return times.filter((t) => t > 0);
}

/** Onset times of `id` accepted at the default threshold. */
function accepted(timeline: FeatureTimeline, id: HitId): number[] {
  const { times, strengths } = timeline.onsets[id];
  return Array.from(times).filter(
    (_, k) => (strengths[k] as number) >= DEFAULT_ONSET_THRESHOLDS[id],
  );
}

/** Finite and within 0..1 (one assertion: the spectrum holds tens of thousands of values). */
function expectUnitRange(values: Float32Array): void {
  expect(values.every((v) => v >= 0 && v <= 1)).toBe(true);
}

function expectIncreasingWithin(times: Float64Array, duration: number): void {
  times.forEach((t, k) => {
    expect(t).toBeGreaterThanOrEqual(0);
    expect(t).toBeLessThanOrEqual(duration);
    if (k > 0) expect(t).toBeGreaterThan(times[k - 1] as number);
  });
}

/** Every invariant of the FeatureTimeline contract, for a track of `samples` samples. */
function expectWellFormed(timeline: FeatureTimeline, samples: number): void {
  const frames = Math.floor((samples - 1) / HOP) + 1;
  expect(timeline.version).toBe(1);
  expect(timeline.hop).toBe(0.01);
  expect(timeline.frames).toBe(frames);
  expect(timeline.duration).toBe(samples / ANALYSIS_RATE);
  expect(timeline.sections).toBeNull();
  expect(timeline.bandEdgesHz).toHaveLength(BAND_COUNT + 1);
  expect(timeline.spectrum).toHaveLength(frames * BAND_COUNT);
  expectUnitRange(timeline.spectrum);
  for (const id of CURVE_IDS) {
    expect(timeline.curves[id]).toBeInstanceOf(Float32Array);
    expect(timeline.curves[id]).toHaveLength(frames);
    expectUnitRange(timeline.curves[id]);
  }
  for (const id of HIT_IDS) {
    const { times, strengths } = timeline.onsets[id];
    expect(strengths).toHaveLength(times.length);
    expectIncreasingWithin(times, timeline.duration);
    for (const s of strengths) {
      expect(s).toBeGreaterThanOrEqual(MIN_ONSET_STRENGTH);
      expect(s).toBeLessThanOrEqual(1);
    }
  }
  const { beats, stats } = timeline;
  expectIncreasingWithin(beats.times, timeline.duration);
  expect(beats.bpm).toBeGreaterThanOrEqual(0);
  expect(beats.confidence).toBeGreaterThanOrEqual(0);
  expect(beats.confidence).toBeLessThanOrEqual(1);
  expect([0, 1, 2, 3]).toContain(beats.downbeat);
  const numbers = [
    ...Object.values(stats).filter((v) => typeof v === 'number'),
    ...Object.values(stats.onsetRate),
  ];
  for (const v of numbers) expect(Number.isFinite(v)).toBe(true);
}

describe('analyzeTrack (end to end on synthetic audio)', () => {
  it('produces a well-formed timeline and reports progress up to exactly 1', () => {
    for (const mono of [drumLoop(128, 6), pad(6), whiteNoise(3), silence(2)]) {
      const ratios: number[] = [];
      const timeline = analyzeTrack(mono, ANALYSIS_RATE, (r) => ratios.push(r));
      expectWellFormed(timeline, mono.length);
      for (let k = 1; k < ratios.length; k++) {
        expect(ratios[k] as number).toBeGreaterThanOrEqual(ratios[k - 1] as number);
      }
      expect(ratios.at(-1)).toBe(1);
    }
  });

  it('reads silence as zeros: no NaN, no onsets, no beats', () => {
    const timeline = analyze(silence(5));
    expectWellFormed(timeline, 5 * ANALYSIS_RATE);
    for (const id of CURVE_IDS) expect(timeline.curves[id].every((v) => v === 0)).toBe(true);
    expect(timeline.spectrum.every((v) => v === 0)).toBe(true);
    for (const id of HIT_IDS) expect(timeline.onsets[id].times).toHaveLength(0);
    expect(timeline.beats.times).toHaveLength(0);
    expect(timeline.beats.bpm).toBe(0);
  });

  it('puts a sine in the spectrum band that contains its frequency', () => {
    for (const hz of [100, 1000, 5000]) {
      const timeline = analyze(sine(hz, 2));
      const row = 100 * BAND_COUNT;
      const bands = timeline.spectrum.subarray(row, row + BAND_COUNT);
      const peak = bands.indexOf(Math.max(...bands));
      expect(timeline.bandEdgesHz[peak]).toBeLessThanOrEqual(hz);
      expect(timeline.bandEdgesHz[peak + 1]).toBeGreaterThan(hz);
    }
  });

  it('tracks a 128 BPM click track: every beat within ±10 ms of a click, bpm within ±0.5', () => {
    const clicks = afterStart(beatTimes(128, 30));
    const { beats } = analyze(clickTrack(128, 30));
    expect(beats.times).toHaveLength(clicks.length);
    for (const t of beats.times) expect(nearest(t, clicks)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(beats.bpm - 128)).toBeLessThanOrEqual(0.5);
    expect(beats.confidence).toBeGreaterThan(0.8);
  });

  it('follows a 118 → 124 BPM ramp beat by beat', () => {
    const clicks = afterStart(rampTimes(118, 124, 30));
    const { beats } = analyze(tempoRamp(118, 124, 30));
    expect(beats.times).toHaveLength(clicks.length);
    for (const t of beats.times) expect(nearest(t, clicks)).toBeLessThanOrEqual(0.01);
    expect(beats.bpm).toBeGreaterThan(118);
    expect(beats.bpm).toBeLessThan(124);
  });

  // The hat detector (7–16 kHz, 576 bins) is the one for broadband noise: its flux varies by ~7 %
  // on stationary noise, where the 5-bin kick band varies by ~80 % and fires on noise.
  it('detects noise bursts within ±15 ms on the hat detector, and nothing on stationary noise', () => {
    const bursts = [0.5, 1.3, 2.2, 3.0, 3.7, 4.9];
    const hats = accepted(analyze(noiseBursts(bursts, 6)), 'hat');
    expect(hats).toHaveLength(bursts.length);
    for (const t of hats) expect(nearest(t, bursts)).toBeLessThanOrEqual(0.015);
    expect(accepted(analyze(whiteNoise(20)), 'hat')).toEqual([]);
  });

  it("lands the drum loop's kicks, snares and hats on the generator's events at default thresholds", () => {
    const events = drumLoopEvents(128, 20);
    const timeline = analyze(drumLoop(128, 20));
    for (const id of HIT_IDS) {
      const times = accepted(timeline, id);
      for (const t of afterStart(events[id])) expect(nearest(t, times)).toBeLessThanOrEqual(0.015);
      for (const t of times) expect(nearest(t, events[id])).toBeLessThanOrEqual(0.015);
    }
    expect(Math.abs(timeline.beats.bpm - 128)).toBeLessThanOrEqual(0.5);
  });

  it('reports no onset and no off-grid beat when a track starts mid-sound', () => {
    // A steady tone already playing at the first sample: nothing happens in its first seconds.
    const tone = analyze(sine(330, 10, 0.07));
    for (const id of HIT_IDS)
      expect(Array.from(tone.onsets[id].times).filter((t) => t < 5)).toEqual([]);
    // A 120 BPM loop entering at 0.45 s over a noise bed: the grid starts on its first kick.
    const loop = analyze(mix(concat(silence(0.45), drumLoop(120, 19.55)), whiteNoise(20, 0.035)));
    expect(nearest(loop.beats.times[0] as number, [0.45])).toBeLessThanOrEqual(0.01);
    expect(loop.beats.confidence).toBeGreaterThan(0.95);
  });

  it('keeps the curves spread over 0..1 after a silent intro, and reads the silence as 0', () => {
    const intro = 4;
    const timeline = analyze(concat(silence(intro), mix(drumLoop(128, 26), pad(26))));
    const music = Math.round(intro / timeline.hop) + 10;
    for (const id of ['level', 'energy', 'bass'] as const) {
      const curve = timeline.curves[id];
      expect(curve.subarray(0, music - 20).every((v) => v === 0)).toBe(true);
      expect(percentile(curve.subarray(music), 5)).toBeLessThan(0.2);
      expect(percentile(curve.subarray(music), 50)).toBeGreaterThan(0.2);
      expect(percentile(curve.subarray(music), 50)).toBeLessThan(0.8);
      expect(percentile(curve.subarray(music), 95)).toBeGreaterThan(0.8);
    }
  });

  it('keeps a band that only holds a noise floor at 0, and a steady tone flat', () => {
    // An 880 Hz tone over a −76 dBFS noise floor: the bass band holds only the noise.
    const { curves } = analyze(mix(sine(880, 20, 0.3), whiteNoise(20, 2.8e-4)));
    for (const id of ['bass', 'level', 'mid'] as const) {
      expect(percentile(curves[id], 99)).toBeLessThan(0.1);
    }
  });

  it('reads the pad as calm and the 128 BPM drum loop as electronic (Auto profile)', () => {
    const calm = analyze(pad(30)).stats;
    const drums = analyze(drumLoop(128, 30)).stats;
    expect(detectProfileId(calm)).toBe('calm');
    expect(detectProfileId(drums)).toBe('electronic');
    expect(calm.fluxMean).toBeLessThan(CALM_MAX_FLUX_MEAN / 4);
    expect(drums.fluxMean).toBeGreaterThan(CALM_MAX_FLUX_MEAN * 2);
    expect(drums.bassRatio).toBeGreaterThan(0.5);
  });
});
