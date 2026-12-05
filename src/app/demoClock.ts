// Heard time for the demo timeline (Phase 1, before real playback exists): the track position
// loops while playing and freezes while paused, like a player that never ends.
import { clamp } from '../core/math.ts';
import type { HeardTime } from '../core/types.ts';

export interface DemoClock {
  /** Feeds createRealtimeClock: `nowMs` is the frame timestamp. */
  heard(nowMs: number): HeardTime;
}

/** Same cap as the realtime clock's dt: a hidden tab resumes where it stopped, without a jump. */
const MAX_STEP_S = 0.1;

export function createDemoClock(durationS: number, playing: () => boolean): DemoClock {
  let time = 0;
  let previousMs: number | null = null;
  return {
    heard(nowMs) {
      const stepS = previousMs === null ? 0 : clamp((nowMs - previousMs) / 1000, 0, MAX_STEP_S);
      previousMs = nowMs;
      const isPlaying = playing();
      const next = time + (isPlaying ? stepS : 0);
      // The wrap is a discontinuity: envelopes snap instead of sweeping back to the start.
      const seeked = next >= durationS;
      time = seeked ? next % durationS : next;
      return { time, seeked, playing: isPlaying };
    },
  };
}
