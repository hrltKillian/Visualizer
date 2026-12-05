import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_RATE,
  BAND_COUNT,
  CURVE_IDS,
  HIT_IDS,
  HOP,
  type OnsetList,
} from '../analysis/types.ts';
import { createDemoTrack } from './demoTimeline.ts';
import { curveAt } from './sampling.ts';

const DEMO = createDemoTrack();
const { timeline } = DEMO;
const PERIOD = 60 / 128;
const BAR_S = 4 * PERIOD;

function inRange01(values: ArrayLike<number>): boolean {
  return Array.from(values).every((v) => v >= 0 && v <= 1);
}

/** Mean of a curve over [from, to) seconds. */
function meanOver(curve: Float32Array, from: number, to: number): number {
  let sum = 0;
  let count = 0;
  for (let t = from; t < to; t += timeline.hop) {
    sum += curveAt(curve, timeline.hop, t);
    count++;
  }
  return sum / count;
}

describe('createDemoTrack', () => {
  it('is shaped like analysis output', () => {
    expect(timeline.version).toBe(1);
    expect(timeline.hop).toBe(HOP / ANALYSIS_RATE);
    expect(timeline.duration).toBe(64);
    expect(timeline.spectrum).toHaveLength(timeline.frames * BAND_COUNT);
    expect(timeline.bandEdgesHz).toHaveLength(BAND_COUNT + 1);
    expect(timeline.sections).toBeNull();
    expect(inRange01(timeline.spectrum)).toBe(true);
    for (const id of CURVE_IDS) {
      expect(timeline.curves[id]).toHaveLength(timeline.frames);
      expect(inRange01(timeline.curves[id])).toBe(true);
    }
    expect(DEMO.sampleRate).toBe(ANALYSIS_RATE);
    expect(DEMO.mono).toHaveLength(64 * ANALYSIS_RATE);
    expect(DEMO.mono.every((v) => v >= -1 && v <= 1)).toBe(true);
  });

  it('plays kicks on every beat, snares on 2 and 4, hats on 8ths', () => {
    const { kick, snare, hat } = timeline.onsets;
    const beats = Array.from(timeline.beats.times);
    expect(beats).toHaveLength(Math.ceil(64 / PERIOD));
    expect(Array.from(kick.times)).toEqual(beats);
    expect(Array.from(snare.times)).toEqual(beats.filter((_, k) => k % 4 === 1 || k % 4 === 3));
    expect(hat.times[1]).toBe(PERIOD / 2);
    expect(timeline.beats).toMatchObject({ bpm: 128, confidence: 0.95, downbeat: 0 });
    for (const id of HIT_IDS) {
      const list: OnsetList = timeline.onsets[id];
      expect(list.strengths.every((s) => s >= 0.05 && s <= 1)).toBe(true);
      // Musical variation, not a flat grid.
      expect(new Set(list.strengths).size).toBeGreaterThan(list.strengths.length / 2);
    }
  });

  it('makes the arrangement visible: the drop is louder than the intro and the break', () => {
    const section = (index: number): [number, number] => [
      index * 4 * BAR_S,
      (index + 1) * 4 * BAR_S,
    ];
    for (const id of ['level', 'energy', 'bass'] as const) {
      const drop = meanOver(timeline.curves[id], ...section(2));
      expect(drop).toBeGreaterThan(meanOver(timeline.curves[id], ...section(0)));
      expect(drop).toBeGreaterThan(meanOver(timeline.curves[id], ...section(3)));
    }
    // The build rises: its last bar is brighter in the highs than its first.
    const build = section(1);
    expect(meanOver(timeline.curves.high, build[1] - BAR_S, build[1])).toBeGreaterThan(
      meanOver(timeline.curves.high, build[0], build[0] + BAR_S),
    );
  });

  it('is deterministic', () => {
    const again = createDemoTrack();
    expect(again.timeline).toEqual(timeline);
    expect(again.mono).toEqual(DEMO.mono);
  });

  it('honours the duration and tempo arguments', () => {
    const short = createDemoTrack(8, 90).timeline;
    expect(short.duration).toBe(8);
    expect(short.beats.bpm).toBe(90);
    expect(short.beats.times[1]).toBeCloseTo(60 / 90, 12);
    expect(short.stats.onsetRate.kick).toBeGreaterThan(0);
  });
});
