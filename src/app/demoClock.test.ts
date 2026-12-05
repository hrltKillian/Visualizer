import { describe, expect, it } from 'vitest';
import { createDemoClock } from './demoClock.ts';

describe('createDemoClock', () => {
  it('starts at 0 and advances with the frame timestamps while playing', () => {
    const clock = createDemoClock(10, () => true);
    expect(clock.heard(5000)).toEqual({ time: 0, seeked: false, playing: true });
    expect(clock.heard(5050).time).toBeCloseTo(0.05, 12);
    expect(clock.heard(5100).time).toBeCloseTo(0.1, 12);
  });

  it('freezes while paused and resumes from the same position', () => {
    let playing = true;
    const clock = createDemoClock(10, () => playing);
    clock.heard(0);
    clock.heard(50);
    playing = false;
    expect(clock.heard(90)).toEqual({
      time: expect.closeTo(0.05, 12),
      seeked: false,
      playing: false,
    });
    playing = true;
    expect(clock.heard(100).time).toBeCloseTo(0.06, 12);
  });

  it('caps a long stall (hidden tab) like the realtime clock caps dt', () => {
    const clock = createDemoClock(10, () => true);
    clock.heard(0);
    expect(clock.heard(60_000).time).toBeCloseTo(0.1, 12);
    expect(clock.heard(59_000).time).toBeCloseTo(0.1, 12);
  });

  it('loops at the duration and flags the wrap as a seek', () => {
    const clock = createDemoClock(0.15, () => true);
    clock.heard(0);
    expect(clock.heard(100)).toEqual({
      time: expect.closeTo(0.1, 12),
      seeked: false,
      playing: true,
    });
    expect(clock.heard(200)).toEqual({
      time: expect.closeTo(0.05, 12),
      seeked: true,
      playing: true,
    });
    expect(clock.heard(250).seeked).toBe(false);
  });
});
