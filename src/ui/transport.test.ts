import { describe, expect, it } from 'vitest';
import {
  CURVE_HEIGHT,
  CURVE_WIDTH,
  curvePath,
  fractionAt,
  fractionOf,
  seekKeyMove,
} from './transport.ts';

/** [x, y] pairs of a path made of M/L commands. */
function points(path: string): [number, number][] {
  return path
    .replace(/^M/, '')
    .replace(/Z$/, '')
    .split('L')
    .map((pair) => pair.split(' ').map(Number) as [number, number]);
}

describe('fractionAt (x → bar fraction)', () => {
  it('maps pixels across the bar to 0..1 and clamps outside it', () => {
    expect(fractionAt(0, 400)).toBe(0);
    expect(fractionAt(100, 400)).toBe(0.25);
    expect(fractionAt(400, 400)).toBe(1);
    expect(fractionAt(-20, 400)).toBe(0);
    expect(fractionAt(480, 400)).toBe(1);
  });

  it('reads 0 for a bar with no width yet', () => {
    expect(fractionAt(10, 0)).toBe(0);
  });
});

describe('fractionOf (time → bar fraction)', () => {
  it('maps time over the duration and clamps', () => {
    expect(fractionOf(30, 120)).toBe(0.25);
    expect(fractionOf(-1, 120)).toBe(0);
    expect(fractionOf(200, 120)).toBe(1);
  });

  it('reads 0 while the duration is unknown', () => {
    expect(fractionOf(10, 0)).toBe(0);
  });

  it('round-trips with fractionAt: a click lands where the playhead will', () => {
    const width = 640;
    const duration = 245;
    const time = fractionAt(160, width) * duration;
    expect(fractionOf(time, duration) * width).toBeCloseTo(160);
  });
});

describe('seekKeyMove (the seek bar as an ARIA slider)', () => {
  const press = (key: string, modifiers: { shiftKey?: boolean; altKey?: boolean } = {}) =>
    seekKeyMove(
      { key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...modifiers },
      200,
    );

  it('jumps to the ends on Home and End', () => {
    expect(press('Home')).toEqual({ to: 0 });
    expect(press('End')).toEqual({ to: 200 });
  });

  it('steps 5 s on the arrows (up = forward), 30 s with Shift or on PageUp/PageDown', () => {
    expect(press('ArrowRight')).toEqual({ by: 5 });
    expect(press('ArrowUp')).toEqual({ by: 5 });
    expect(press('ArrowLeft')).toEqual({ by: -5 });
    expect(press('ArrowDown')).toEqual({ by: -5 });
    expect(press('ArrowRight', { shiftKey: true })).toEqual({ by: 30 });
    expect(press('ArrowDown', { shiftKey: true })).toEqual({ by: -30 });
    expect(press('PageUp')).toEqual({ by: 30 });
    expect(press('PageDown')).toEqual({ by: -30 });
  });

  it('leaves Space, other keys and Alt+arrows (AV offset) to the shortcut table', () => {
    expect(press(' ')).toBeNull();
    expect(press('m')).toBeNull();
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
  });
});

describe('curvePath', () => {
  it('draws nothing under two points', () => {
    expect(curvePath([])).toBe('');
    expect(curvePath([0.5])).toBe('');
  });

  it('spans the full width: top edge left to right, bottom edge back, closed', () => {
    const path = curvePath([0, 0.5, 1]);
    expect(path.startsWith('M0 ')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
    const xs = points(path).map(([x]) => x);
    expect(xs).toEqual([0, CURVE_WIDTH / 2, CURVE_WIDTH, CURVE_WIDTH, CURVE_WIDTH / 2, 0]);
  });

  it('mirrors each value around the middle line, louder = taller', () => {
    const pts = points(curvePath([0, 0.5, 1]));
    const mid = CURVE_HEIGHT / 2;
    const heights = [0, 1, 2].map((i) => {
      const top = pts[i]?.[1] ?? Number.NaN;
      const bottom = pts[pts.length - 1 - i]?.[1] ?? Number.NaN;
      expect(mid - top).toBeCloseTo(bottom - mid, 1);
      return bottom - top;
    });
    expect(heights[0]).toBeGreaterThan(0); // silence still draws a thin band
    expect(heights[1]).toBeGreaterThan(heights[0] ?? 0);
    expect(heights[2]).toBeCloseTo(CURVE_HEIGHT);
  });

  it('clamps out-of-range values and treats NaN as silence', () => {
    expect(curvePath([2, -1])).toBe(curvePath([1, 0]));
    expect(curvePath([Number.NaN, 1])).toBe(curvePath([0, 1]));
  });

  it('stays within the viewBox for a full overview', () => {
    const overview = Float32Array.from({ length: 512 }, (_, i) => (i % 7) / 6);
    for (const [x, y] of points(curvePath(overview))) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(CURVE_WIDTH);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(CURVE_HEIGHT);
    }
  });
});
