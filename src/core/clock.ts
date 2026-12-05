// The two Tick producers: wall-clock playback and fixed-step export share one frame loop.

import { clamp } from './math.ts';
import type { Clock, FixedStepClockOptions, HeardTime, Tick } from './types.ts';

/** A long stall (tab hidden, breakpoint) must not jump animations: dt is capped at 100 ms. */
const MAX_DT_S = 0.1;

/**
 * Offline clock for export: every frame advances exactly 1/fps. `time` stays at `start` for the
 * first `holdS` seconds so effects can warm up (trails, smoothing) before the track moves.
 */
export function createFixedStepClock(
  start: number,
  fps: number,
  { holdS = 0 }: FixedStepClockOptions = {},
): Clock {
  const dt = 1 / fps;
  let frame = 0;
  return {
    next(): Tick {
      // Derived from the frame index rather than accumulated: no float drift over long exports.
      const time = start + Math.max(0, frame / fps - holdS);
      const tick = { time, dt, frame, seeked: frame === 0, playing: true };
      frame++;
      return tick;
    },
  };
}

/**
 * Live clock: `now()` is the latest rAF timestamp (ms) and `heard()` maps it to the audible track
 * position. Reads no global timer itself, so it stays testable and deterministic.
 */
export function createRealtimeClock(source: {
  now(): number;
  heard(nowMs: number): HeardTime;
}): Clock {
  let frame = 0;
  let previousMs: number | null = null;
  return {
    next(): Tick {
      const nowMs = source.now();
      const dt = previousMs === null ? 0 : clamp((nowMs - previousMs) / 1000, 0, MAX_DT_S);
      previousMs = nowMs;
      const { time, seeked, playing } = source.heard(nowMs);
      return { time, dt, frame: frame++, seeked, playing };
    },
  };
}
