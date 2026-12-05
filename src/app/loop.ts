// The realtime driver: one frameStep per requestAnimationFrame (three's FRAME-type node updates,
// bloom and passes, advance with rAF), capped at 60 fps on high-refresh displays, paused while the
// tab is hidden. The exporter drives frameStep itself and never runs alongside this loop.
import { createRealtimeClock } from '../core/clock.ts';
import type { HeardTime } from '../core/types.ts';
import type { Settings } from './settings.ts';
import type { FrameStep } from './types.ts';

export type FpsCap = Settings['fpsCap'];

export interface LoopDeps {
  /** Heard track time at a frame timestamp (demo clock, later the media clock). */
  heard(nowMs: number): HeardTime;
  frameStep: FrameStep;
  fpsCap(): FpsCap;
  /** While true, start() and tab-visible resumes do nothing: the exporter owns the frames. */
  exporting(): boolean;
}

export interface Loop {
  start(): void;
  stop(): void;
  /** True between start() and stop(), also while paused by a hidden tab. */
  readonly running: boolean;
}

/** 1 ms under a 60 Hz frame: rAF timestamps jitter, a 60 Hz display must never drop to 30. */
export const MIN_FRAME_INTERVAL_MS = 1000 / 60 - 1;

/**
 * Whether the rAF at `nowMs` renders. Under the '60' cap, a frame closer than ~16 ms to the last
 * rendered one is skipped: 120 and 240 Hz displays render every 2nd/4th rAF (exactly 60 fps).
 */
export function shouldRender(nowMs: number, lastRenderedMs: number | null, cap: FpsCap): boolean {
  if (cap === 'display' || lastRenderedMs === null) return true;
  return nowMs - lastRenderedMs >= MIN_FRAME_INTERVAL_MS;
}

export function createLoop(deps: LoopDeps): Loop {
  let frameMs = 0;
  let lastRenderedMs: number | null = null;
  let request = 0;
  let running = false;
  // Reads the rAF timestamp rather than a wall clock: every consumer of a frame sees one time.
  const clock = createRealtimeClock({ now: () => frameMs, heard: deps.heard });

  function frame(nowMs: number): void {
    // Requested first, so one throwing frame does not stop the visuals for good.
    request = requestAnimationFrame(frame);
    if (!shouldRender(nowMs, lastRenderedMs, deps.fpsCap())) return;
    lastRenderedMs = nowMs;
    frameMs = nowMs;
    deps.frameStep.step(clock.next());
  }

  function schedule(): void {
    if (request !== 0 || !running || document.hidden || deps.exporting()) return;
    request = requestAnimationFrame(frame);
  }

  function cancel(): void {
    cancelAnimationFrame(request);
    request = 0;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
    else schedule();
  });

  return {
    start() {
      if (deps.exporting()) return;
      running = true;
      schedule();
    },
    stop() {
      running = false;
      cancel();
    },
    get running() {
      return running;
    },
  };
}
