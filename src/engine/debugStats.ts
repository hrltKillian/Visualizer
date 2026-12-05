// Frame meter for the debug panel: wall-clock fps and CPU time of engine.render(). GPU time stays
// null: r187 timestamp queries return garbage on Chrome/macOS (decisions.md, spike A).
import type { Backend, DebugStats } from './types.ts';

/** Averaging window: long enough to be stable, short enough to show a hitch. */
const WINDOW_MS = 500;

export interface FrameMeter {
  /** Call first thing in render(). */
  begin(): void;
  /** Call last thing in render(), with this frame's draw calls and drawing-buffer pixels. */
  end(drawCalls: number, pixels: number): void;
  /** A snapshot (a fresh object: callers may keep it). */
  read(backend: Backend): DebugStats;
}

export function createFrameMeter(now: () => number = () => performance.now()): FrameMeter {
  const latest = { fps: 0, cpuMs: 0, pixels: 0, drawCalls: 0 };
  // A window runs from one frame end to another: fps counts frame intervals, not calls.
  let windowStart: number | null = null;
  let frames = 0;
  let cpuTotal = 0;
  let frameStart = 0;
  return {
    begin() {
      frameStart = now();
    },
    end(drawCalls, pixels) {
      const time = now();
      latest.drawCalls = drawCalls;
      latest.pixels = pixels;
      if (windowStart === null) {
        windowStart = time;
        return;
      }
      frames++;
      cpuTotal += time - frameStart;
      const elapsed = time - windowStart;
      if (elapsed < WINDOW_MS) return;
      latest.fps = (frames * 1000) / elapsed;
      latest.cpuMs = cpuTotal / frames;
      windowStart = time;
      frames = 0;
      cpuTotal = 0;
    },
    read(backend) {
      return { ...latest, gpuMs: null, backend };
    },
  };
}
