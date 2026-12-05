import { describe, expect, it } from 'vitest';
import {
  BAND_COUNT,
  CURVE_IDS,
  type FeatureTimeline,
  HIT_IDS,
  type OnsetList,
} from '../analysis/types.ts';
import { createFixedStepClock } from '../core/clock.ts';
import type { Tick } from '../core/types.ts';
import { createDemoTrack } from './demoTimeline.ts';
import { COINCIDENT_S } from './flashLimiter.ts';
import { PROFILES } from './profiles.ts';
import { createSampler } from './sampler.ts';
import { curveAt, spectrumAt } from './sampling.ts';
import { FEATURE_IDS, PULSE_IDS } from './sources.ts';
import type { FeatureFrame, Profile } from './types.ts';

const DEMO = createDemoTrack();
const PROFILE = PROFILES.electronic;
const FPS = 60;
const DT = 1 / FPS;
// 128 BPM: one bar = 1.875 s, so bar 10.7 is in the drop and bar 13.3 in the break.
const DROP_S = 20;
const BREAK_S = 25;

/** Every tick of the demo at 60 fps (frame 0 is flagged seeked by the fixed-step clock). */
function demoTicks(durationS = DEMO.timeline.duration): Tick[] {
  const clock = createFixedStepClock(0, FPS);
  return Array.from({ length: Math.floor(durationS * FPS) }, () => clock.next());
}

const TICKS = demoTicks();

function tick(time: number, patch: Partial<Tick> = {}): Tick {
  return { time, dt: DT, frame: 0, seeked: false, playing: true, ...patch };
}

function acceptedTimes(list: OnsetList, threshold: number): number[] {
  return Array.from(list.times).filter((_, i) => (list.strengths[i] as number) >= threshold);
}

function withThresholds(threshold: number): Profile {
  return { ...PROFILE, onsetThreshold: { kick: threshold, snare: threshold, hat: threshold } };
}

/** No sound at all: zero curves and spectrum, no onsets, no beats. */
function silentTimeline(frames: number): FeatureTimeline {
  const empty = (): OnsetList => ({ times: new Float64Array(0), strengths: new Float32Array(0) });
  const curve = (): Float32Array => new Float32Array(frames);
  return {
    ...DEMO.timeline,
    frames,
    duration: frames * DEMO.timeline.hop,
    spectrum: new Float32Array(frames * BAND_COUNT),
    curves: Object.fromEntries(CURVE_IDS.map((id) => [id, curve()])) as FeatureTimeline['curves'],
    onsets: { kick: empty(), snare: empty(), hat: empty() },
    beats: { times: new Float64Array(0), bpm: 0, confidence: 0, downbeat: 0 },
  };
}

function snapshot(frame: Readonly<FeatureFrame>): FeatureFrame {
  return structuredClone(frame) as FeatureFrame;
}

describe('createSampler', () => {
  it('fills and returns one preallocated frame', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const first = sampler.sample(tick(1, { seeked: true }));
    const { spectrum, waveform, recent } = first;
    const second = sampler.sample(tick(1 + DT));
    expect(second).toBe(first);
    expect(second.spectrum).toBe(spectrum);
    expect(second.waveform).toBe(waveform);
    expect(second.recent).toBe(recent);
    expect(second.section).toBeNull();
  });

  it('fires each accepted kick exactly once, on the first 60 fps frame at or after it', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const kicks = DEMO.timeline.onsets.kick;
    const hits: { time: number; strength: number }[] = [];
    for (const t of TICKS) {
      const strength = sampler.sample(t).hits.kick;
      if (strength > 0) hits.push({ time: t.time, strength });
    }
    const last = TICKS.at(-1)?.time ?? 0;
    // Frame 0 is a seek: an event at t = 0 is not "new".
    const expected = acceptedTimes(kicks, PROFILE.onsetThreshold.kick).filter(
      (k) => k > 0 && k <= last,
    );
    expect(hits).toHaveLength(expected.length);
    hits.forEach((hit, i) => {
      const kick = expected[i] as number;
      expect(hit.time - kick).toBeGreaterThanOrEqual(0);
      expect(hit.time - kick).toBeLessThan(DT);
      expect(hit.strength).toBe(kicks.strengths[kicks.times.indexOf(kick)]);
    });
  });

  it('keeps every value and safe value in [0, 1] and phases in [0, 1)', () => {
    const sampler = createSampler(DEMO, PROFILE);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let maxPhase = 0;
    for (const t of TICKS) {
      const frame = sampler.sample(t);
      const values = [
        ...FEATURE_IDS.flatMap((id) => [frame.values[id], frame.safe[id]]),
        ...frame.spectrum,
      ];
      min = Math.min(min, ...values);
      max = Math.max(max, ...values);
      maxPhase = Math.max(maxPhase, frame.values.beatPhase, frame.values.barPhase);
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThanOrEqual(1);
    expect(maxPhase).toBeLessThan(1);
  });

  it('never fires more than 3 safe flashes in any one-second window, across all sources', () => {
    const sampler = createSampler(DEMO, PROFILE);
    // Frames with any safe hit, then clustered like the limiter: hits within COINCIDENT_S of a
    // flash's start (plus one frame of sampling) are that same flash.
    const flashStarts: number[] = [];
    for (const t of TICKS) {
      const frame = sampler.sample(t);
      if (!PULSE_IDS.some((id) => frame.safeHits[id] > 0)) continue;
      const last = flashStarts.at(-1);
      if (last === undefined || t.time - last > COINCIDENT_S + 1 / 60) flashStarts.push(t.time);
    }
    expect(flashStarts.length).toBeGreaterThan(0);
    for (const time of flashStarts) {
      const inWindow = flashStarts.filter((other) => other > time - 1 && other <= time);
      expect(inWindow.length).toBeLessThanOrEqual(3);
    }
  });

  it('runs the beat clock on the grid and extrapolates it past both ends', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const period = 60 / DEMO.timeline.beats.bpm;
    const beat = (t: number) => sampler.sample(tick(t, { seeked: true })).beat;

    const inside = beat(9.25 * period);
    expect(inside.index).toBe(9);
    expect(inside.phase).toBeCloseTo(0.25, 9);
    expect(inside.count).toBeCloseTo(9.25, 9);
    expect(inside.bar).toBe(2);
    expect(inside.barPhase).toBeCloseTo((1 + 0.25) / 4, 9);
    expect(inside.bpm).toBe(128);
    expect(inside.confidence).toBe(0.95);

    const lastIndex = DEMO.timeline.beats.times.length - 1;
    const lastBeat = DEMO.timeline.beats.times[lastIndex] as number;
    const after = beat(lastBeat + 2.5 * period);
    expect(after.index).toBe(lastIndex + 2);
    expect(after.phase).toBeCloseTo(0.5, 9);

    const before = beat(-0.5 * period);
    expect(before.index).toBe(-1);
    expect(before.phase).toBeCloseTo(0.5, 9);
    expect(before.bar).toBe(-1);
    expect(before.barPhase).toBeCloseTo((3 + 0.5) / 4, 9);
  });

  it('eases the safe phases and drives the values phases as saws', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const period = 60 / DEMO.timeline.beats.bpm;
    const frame = sampler.sample(tick(4.25 * period, { seeked: true }));
    expect(frame.values.beatPhase).toBeCloseTo(0.25, 9);
    expect(frame.safe.beatPhase).toBeCloseTo(0.5, 9);
    expect(frame.values.barPhase).toBeCloseTo(0.0625, 9);
    expect(frame.safe.barPhase).toBeCloseTo(0.5 - 0.5 * Math.cos(2 * Math.PI * 0.0625), 9);
  });

  it('stays finite on an all-zero timeline, even without frames', () => {
    for (const timeline of [silentTimeline(100), silentTimeline(0)]) {
      const sampler = createSampler({ timeline, mono: null, sampleRate: 32000 }, PROFILE);
      for (const time of [-5, 0, 0.5, 3]) {
        const frame = sampler.sample(tick(time));
        for (const id of FEATURE_IDS) {
          expect(frame.values[id]).toBe(0);
          expect(frame.safe[id]).toBe(0);
        }
        for (const id of PULSE_IDS)
          expect(Array.from(frame.recent[id])).toEqual(Array(8).fill(-1000));
        expect(Object.values(frame.beat).every(Number.isFinite)).toBe(true);
        expect(frame.spectrum.every((v) => v === 0)).toBe(true);
        expect(frame.waveform.every((v) => v === 0)).toBe(true);
      }
    }
  });

  it('re-filters onsets on setProfile without re-analysis', () => {
    const sampler = createSampler(DEMO, withThresholds(2));
    const t = 10;
    sampler.sample(tick(t - DT, { seeked: true }));
    let frame = sampler.sample(tick(t));
    for (const id of HIT_IDS) {
      expect(frame.values[id]).toBe(0);
      expect(frame.safe[id]).toBe(0);
      expect(frame.recent[id][0]).toBe(-1000);
    }
    sampler.setProfile(withThresholds(0));
    frame = sampler.sample(tick(t + DT));
    const kicks = DEMO.timeline.onsets.kick;
    expect(frame.recent.kick[0]).toBeCloseTo(
      acceptedTimes(kicks, 0)
        .filter((k) => k <= t)
        .at(-1) ?? 0,
      4,
    );
    expect(frame.values.kick).toBeGreaterThan(0);
    expect(frame.values.beat).toBeGreaterThan(0);
  });

  it('lists the last 8 accepted times, newest first, padded with -1000', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const snares = acceptedTimes(DEMO.timeline.onsets.snare, PROFILE.onsetThreshold.snare);
    for (const t of [0.2, 3, 30]) {
      const frame = sampler.sample(tick(t, { seeked: true }));
      const expected = snares
        .filter((s) => s <= t)
        .slice(-8)
        .reverse();
      while (expected.length < 8) expected.push(-1000);
      expect(Array.from(frame.recent.snare)).toEqual(expected.map(Math.fround));
      // The safe list is a subset of the accepted one.
      for (const time of frame.recentSafe.snare) {
        if (time !== -1000) expect(snares.map(Math.fround)).toContain(time);
      }
    }
  });

  it('snaps envelopes on seek and smooths them otherwise', () => {
    const { timeline } = DEMO;
    const sampler = createSampler(DEMO, PROFILE);
    // From the drop (loud) to the break (quiet) without a seek flag: the envelope lags behind.
    sampler.sample(tick(DROP_S, { seeked: true }));
    const smoothed = sampler.sample(tick(BREAK_S));
    const raw = curveAt(timeline.curves.level, timeline.hop, BREAK_S);
    expect(Math.abs(smoothed.values.level - raw)).toBeGreaterThan(0.01);

    const snapped = sampler.sample(tick(BREAK_S, { seeked: true }));
    for (const id of CURVE_IDS) {
      expect(snapped.values[id]).toBe(curveAt(timeline.curves[id], timeline.hop, BREAK_S));
      expect(snapped.safe[id]).toBe(snapped.values[id]);
    }
    const spectrum = new Float32Array(BAND_COUNT);
    spectrumAt(timeline, BREAK_S, spectrum);
    expect(Array.from(snapped.spectrum)).toEqual(Array.from(spectrum));
    expect(Object.values(snapped.hits).every((v) => v === 0)).toBe(true);
  });

  it('delivers no new hit while paused on an event', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const kick = acceptedTimes(DEMO.timeline.onsets.kick, PROFILE.onsetThreshold.kick)[4] as number;
    sampler.sample(tick(kick - DT, { seeked: true }));
    expect(sampler.sample(tick(kick)).hits.kick).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) {
      expect(sampler.sample(tick(kick, { playing: false })).hits.kick).toBe(0);
    }
  });

  it('fills the waveform from the mono track', () => {
    const sampler = createSampler(DEMO, PROFILE);
    const frame = sampler.sample(tick(0.5, { seeked: true }));
    expect(frame.waveform.some((v) => v !== 0)).toBe(true);
  });

  it('is deterministic: the same ticks give the same frames', () => {
    const a = createSampler(DEMO, PROFILE);
    const b = createSampler(DEMO, PROFILE);
    const ticks = [...demoTicks(4), tick(20, { seeked: true }), tick(20 + DT), tick(20 + 2 * DT)];
    ticks.forEach((t, i) => {
      if (i === 120) {
        a.setProfile(PROFILES.calm);
        b.setProfile(PROFILES.calm);
      }
      expect(snapshot(a.sample(t))).toEqual(snapshot(b.sample(t)));
    });
  });
});
