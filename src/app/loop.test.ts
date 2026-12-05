import { describe, expect, it } from 'vitest';
import { type FpsCap, MIN_FRAME_INTERVAL_MS, shouldRender } from './loop.ts';

/** Which of `count` rAFs at `hz` render, starting at t = 0, with optional per-frame jitter. */
function rendered(hz: number, count: number, cap: FpsCap, jitterMs = 0): number[] {
  const frames: number[] = [];
  let last: number | null = null;
  for (let i = 0; i < count; i++) {
    const now = (i * 1000) / hz + (i % 2 === 0 ? jitterMs : -jitterMs);
    if (shouldRender(now, last, cap)) {
      frames.push(i);
      last = now;
    }
  }
  return frames;
}

describe('shouldRender (fps cap)', () => {
  it('always renders the first frame', () => {
    expect(shouldRender(1234, null, '60')).toBe(true);
  });

  it('renders every rAF of a 60 Hz display, even with timestamp jitter', () => {
    expect(rendered(60, 120, '60', 0.4)).toHaveLength(120);
  });

  it('halves a 120 Hz display to exactly 60 fps', () => {
    const frames = rendered(120, 240, '60', 0.3);
    expect(frames).toHaveLength(120);
    expect(frames.every((frame) => frame % 2 === 0)).toBe(true);
  });

  it('quarters a 240 Hz display to 60 fps', () => {
    expect(rendered(240, 480, '60')).toHaveLength(120);
  });

  it('never exceeds 60 fps on other high refresh rates', () => {
    for (const hz of [90, 100, 144, 165]) {
      expect(rendered(hz, hz * 2, '60').length).toBeLessThanOrEqual(120);
    }
  });

  it("renders every rAF under the 'display' cap", () => {
    expect(rendered(144, 288, 'display')).toHaveLength(288);
  });

  it('skips only frames closer than one 60 Hz frame minus the jitter slack', () => {
    expect(shouldRender(100 + MIN_FRAME_INTERVAL_MS, 100, '60')).toBe(true);
    expect(shouldRender(100 + MIN_FRAME_INTERVAL_MS - 0.01, 100, '60')).toBe(false);
  });
});
