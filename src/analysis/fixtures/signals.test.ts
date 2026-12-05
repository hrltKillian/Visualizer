import { describe, expect, it } from 'vitest';
import { ANALYSIS_RATE } from '../types.ts';
import {
  beatTimes,
  clicks,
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
  whiteNoise,
} from './signals.ts';

function rms(x: Float32Array, from = 0, to = x.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += (x[i] as number) ** 2;
  return Math.sqrt(sum / (to - from));
}

describe('signals', () => {
  it('have round(duration · rate) samples', () => {
    expect(silence(1)).toHaveLength(ANALYSIS_RATE);
    expect(sine(440, 0.5)).toHaveLength(ANALYSIS_RATE / 2);
    expect(drumLoop(120, 2)).toHaveLength(2 * ANALYSIS_RATE);
    expect(pad(0.25)).toHaveLength(ANALYSIS_RATE / 4);
  });

  it('sine has the requested amplitude (RMS = A/√2)', () => {
    expect(rms(sine(1000, 1, 0.5))).toBeCloseTo(0.5 / Math.SQRT2, 4);
  });

  it('noise is deterministic per seed and different across seeds', () => {
    expect(whiteNoise(0.1, 0.5, 4)).toEqual(whiteNoise(0.1, 0.5, 4));
    expect(whiteNoise(0.1, 0.5, 4)).not.toEqual(whiteNoise(0.1, 0.5, 5));
    expect(drumLoop(128, 1)).toEqual(drumLoop(128, 1));
    for (const v of whiteNoise(0.1, 0.5)) expect(Math.abs(v)).toBeLessThanOrEqual(0.5);
  });

  it('mix sums and keeps the longest length', () => {
    const out = mix(new Float32Array([1, 2, 3]), new Float32Array([10]));
    expect([...out]).toEqual([11, 2, 3]);
  });

  it('concat puts the signals one after the other', () => {
    const out = concat(new Float32Array([1, 2]), new Float32Array(0), new Float32Array([3]));
    expect([...out]).toEqual([1, 2, 3]);
  });
});

describe('event times', () => {
  it('beatTimes spaces beats by 60/bpm from 0, before the end', () => {
    const times = beatTimes(120, 2);
    expect(times).toEqual([0, 0.5, 1, 1.5]);
  });

  it('rampTimes follows the tempo ramp', () => {
    const times = rampTimes(118, 124, 60);
    const first = (times[1] as number) - (times[0] as number);
    const last = (times.at(-1) as number) - (times.at(-2) as number);
    expect(times[0]).toBe(0);
    expect(60 / first).toBeCloseTo(118, 0);
    expect(60 / last).toBeCloseTo(124, 0);
    expect(rampTimes(120, 120, 2)).toEqual(beatTimes(120, 2));
  });

  it('drumLoopEvents puts snares on beats 2 and 4 and hats on eighths', () => {
    const e = drumLoopEvents(120, 2);
    expect(e.kick).toEqual([0, 0.5, 1, 1.5]);
    expect(e.snare).toEqual([0.5, 1.5]);
    expect(e.hat).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]);
  });

  it('clicks and bursts start exactly at their sample and are silent before', () => {
    const at = Math.round(0.3 * ANALYSIS_RATE);
    for (const x of [clicks([0.3], 1), noiseBursts([0.3], 1)]) {
      expect(rms(x, 0, at)).toBe(0);
      expect(x[at]).not.toBe(0);
    }
    expect(rms(clickTrack(120, 1), 0, Math.round(0.5 * ANALYSIS_RATE) - 400)).toBeGreaterThan(0);
  });

  it('pad has no transient: it fades in from silence and stays smooth', () => {
    const x = pad(4);
    expect(Math.abs(x[0] as number)).toBe(0);
    let maxStep = 0;
    for (let i = 1; i < x.length; i++) {
      maxStep = Math.max(maxStep, Math.abs((x[i] as number) - (x[i - 1] as number)));
    }
    expect(maxStep).toBeLessThan(0.05);
  });
});
