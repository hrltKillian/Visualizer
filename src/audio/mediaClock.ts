// Heard track time while a track plays: a smooth, monotonic estimate of <audio>.currentTime
// (which updates coarsely), compensated for the output latency and the user's AV offset.
import type { HeardTime } from '../core/types.ts';
import type { MediaClock, Player } from './types.ts';

export interface MediaClockDeps {
  player: Pick<Player, 'mediaTime' | 'paused' | 'outputLatency'>;
  /** settings.avOffsetMs: positive = visuals later. */
  avOffsetMs(): number;
}

/**
 * Below this error the estimate is slewed; above it, it snaps (seek, stall, resume after a jump).
 * A latency or AV-offset change larger than this is a discontinuity too.
 */
const SNAP_S = 0.05;
/** Fraction of the error corrected per frame: hides the jitter of the coarse media time. */
const SLEW = 0.1;
/**
 * A longer frame gap is a discontinuity (a hidden tab, a breakpoint). Well above a slow frame or a
 * GC pause: flagging those would snap the envelopes and drop their onsets on a struggling device.
 */
const MAX_GAP_MS = 500;

/** Pure: reads the player and the offset at each call, never the wall clock (nowMs is given). */
export function createMediaClock({ player, avOffsetMs }: MediaClockDeps): MediaClock {
  let estimate = 0;
  let previousMs = 0;
  let previousShift = 0;
  let primed = false;

  return {
    heard(nowMs: number): HeardTime {
      const reported = player.mediaTime();
      const playing = !player.paused;
      // Subtracted after the estimate, so a change moves the heard time directly (a Bluetooth
      // switch, the first latency read once the output starts, an AV-offset edit).
      const shift = player.outputLatency() + avOffsetMs() / 1000;
      const gapMs = nowMs - previousMs;
      // The first reading has no past: it is a discontinuity from whatever was shown before. So
      // are a large shift change and a return to a hidden tab, which extrapolation hides.
      let seeked =
        !primed || Math.abs(shift - previousShift) > SNAP_S || (playing && gapMs > MAX_GAP_MS);
      const predicted = estimate + (playing && primed ? Math.max(0, gapMs) / 1000 : 0);
      const error = reported - predicted;
      if (!primed || Math.abs(error) >= SNAP_S) {
        seeked = true;
        estimate = reported;
      } else if (playing) {
        // Never backwards while playing: a late coarse report must not rewind the visuals.
        estimate = Math.max(estimate, predicted + SLEW * error);
      } else {
        // Paused: the media time is exact and still, so the estimate settles on it and freezes.
        estimate = reported;
      }
      primed = true;
      previousMs = nowMs;
      previousShift = shift;
      const time = Math.max(0, estimate - shift);
      return { time, seeked, playing };
    },
  };
}
