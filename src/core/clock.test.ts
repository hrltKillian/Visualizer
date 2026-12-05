import { describe, expect, it } from 'vitest';
import { createFixedStepClock, createRealtimeClock } from './clock.ts';
import type { HeardTime } from './types.ts';

describe('createFixedStepClock', () => {
  it('advances exactly one frame per call', () => {
    const clock = createFixedStepClock(10, 4);
    expect(clock.next()).toEqual({ time: 10, dt: 0.25, frame: 0, seeked: true, playing: true });
    expect(clock.next()).toEqual({ time: 10.25, dt: 0.25, frame: 1, seeked: false, playing: true });
    expect(clock.next()).toEqual({ time: 10.5, dt: 0.25, frame: 2, seeked: false, playing: true });
  });

  it('holds time at start during holdS while frames advance', () => {
    const clock = createFixedStepClock(0, 4, { holdS: 0.5 });
    const ticks = Array.from({ length: 5 }, () => clock.next());
    expect(ticks.map((t) => t.time)).toEqual([0, 0, 0, 0.25, 0.5]);
    expect(ticks.map((t) => t.frame)).toEqual([0, 1, 2, 3, 4]);
    expect(ticks.map((t) => t.dt)).toEqual([0.25, 0.25, 0.25, 0.25, 0.25]);
    expect(ticks.map((t) => t.seeked)).toEqual([true, false, false, false, false]);
  });

  it('does not drift over a long export', () => {
    const clock = createFixedStepClock(0, 60);
    let tick = clock.next();
    for (let i = 0; i < 60 * 600; i++) tick = clock.next();
    expect(tick.time).toBe(600);
  });
});

describe('createRealtimeClock', () => {
  function fakeSource(timestamps: number[], heard: (nowMs: number) => HeardTime) {
    let i = 0;
    const seen: number[] = [];
    return {
      seen,
      now: () => timestamps[Math.min(i++, timestamps.length - 1)] as number,
      heard: (nowMs: number) => {
        seen.push(nowMs);
        return heard(nowMs);
      },
    };
  }

  it('starts with dt 0, then measures and clamps dt to [0, 0.1]', () => {
    const source = fakeSource([1000, 1016, 1500, 1400, 1420], () => ({
      time: 0,
      seeked: false,
      playing: true,
    }));
    const clock = createRealtimeClock(source);
    const dts = Array.from({ length: 5 }, () => clock.next().dt);
    expect(dts[0]).toBe(0);
    expect(dts[1]).toBeCloseTo(0.016, 12);
    expect(dts[2]).toBe(0.1);
    expect(dts[3]).toBe(0);
    expect(dts[4]).toBeCloseTo(0.02, 12);
  });

  it('counts frames and takes time/seeked/playing from heard(now)', () => {
    const source = fakeSource([0, 16, 32], (nowMs) => ({
      time: nowMs / 1000,
      seeked: nowMs === 16,
      playing: nowMs !== 32,
    }));
    const clock = createRealtimeClock(source);
    const ticks = Array.from({ length: 3 }, () => clock.next());
    expect(source.seen).toEqual([0, 16, 32]);
    expect(ticks.map((t) => t.frame)).toEqual([0, 1, 2]);
    expect(ticks.map((t) => t.time)).toEqual([0, 0.016, 0.032]);
    expect(ticks.map((t) => t.seeked)).toEqual([false, true, false]);
    expect(ticks.map((t) => t.playing)).toEqual([true, true, false]);
  });
});
