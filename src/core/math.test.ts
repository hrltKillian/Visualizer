import { describe, expect, it } from 'vitest';
import {
  clamp,
  clamp01,
  fract,
  invLerp,
  lastIndexAtOrBefore,
  lerp,
  mod,
  smoothstep,
} from './math.ts';

describe('clamp', () => {
  it('bounds values to the range', () => {
    expect(clamp(-1, 0, 2)).toBe(0);
    expect(clamp(1.5, 0, 2)).toBe(1.5);
    expect(clamp(3, 0, 2)).toBe(2);
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(0.25)).toBe(0.25);
    expect(clamp01(7)).toBe(1);
  });
});

describe('lerp / invLerp', () => {
  it('are inverses of each other', () => {
    expect(lerp(2, 6, 0)).toBe(2);
    expect(lerp(2, 6, 0.25)).toBe(3);
    expect(lerp(2, 6, 1)).toBe(6);
    expect(invLerp(2, 6, 3)).toBe(0.25);
    expect(invLerp(6, 2, 3)).toBe(0.75);
  });

  it('invLerp returns 0 on an empty range instead of NaN', () => {
    expect(invLerp(4, 4, 4)).toBe(0);
    expect(invLerp(4, 4, 9)).toBe(0);
  });
});

describe('smoothstep', () => {
  it('is clamped and symmetric around the midpoint', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 0)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 1)).toBe(1);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.25)).toBeCloseTo(1 - smoothstep(0, 1, 0.75), 12);
  });

  it('degrades to a hard step when both edges are equal', () => {
    expect(smoothstep(1, 1, 0.999)).toBe(0);
    expect(smoothstep(1, 1, 1)).toBe(1);
    expect(smoothstep(1, 1, 2)).toBe(1);
  });
});

describe('fract / mod', () => {
  it('fract stays in [0, 1) for negative inputs', () => {
    expect(fract(2.25)).toBe(0.25);
    expect(fract(-0.25)).toBe(0.75);
    expect(fract(3)).toBe(0);
  });

  it('mod is never negative for a positive divisor', () => {
    expect(mod(7, 3)).toBe(1);
    expect(mod(-1, 3)).toBe(2);
    expect(mod(-3, 3)).toBe(0);
    expect(mod(-7.5, 2)).toBe(0.5);
  });
});

describe('lastIndexAtOrBefore', () => {
  const sorted = new Float64Array([1, 2, 2, 4, 8]);

  it('returns -1 for an empty array', () => {
    expect(lastIndexAtOrBefore([], 5)).toBe(-1);
  });

  it('returns -1 before the first element', () => {
    expect(lastIndexAtOrBefore(sorted, 0.5)).toBe(-1);
  });

  it('returns the exact hit, the last one among duplicates', () => {
    expect(lastIndexAtOrBefore(sorted, 1)).toBe(0);
    expect(lastIndexAtOrBefore(sorted, 2)).toBe(2);
    expect(lastIndexAtOrBefore(sorted, 4)).toBe(3);
    expect(lastIndexAtOrBefore(sorted, 8)).toBe(4);
  });

  it('returns the previous element between two values', () => {
    expect(lastIndexAtOrBefore(sorted, 3)).toBe(2);
    expect(lastIndexAtOrBefore(sorted, 7.99)).toBe(3);
  });

  it('returns the last index after the last element', () => {
    expect(lastIndexAtOrBefore(sorted, 100)).toBe(4);
  });

  it('agrees with a linear scan', () => {
    const values = [0, 0.5, 0.5, 1, 3, 3, 3, 9];
    for (let x = -1; x <= 10; x += 0.25) {
      const expected = values.findLastIndex((v) => v <= x);
      expect(lastIndexAtOrBefore(values, x)).toBe(expected);
    }
  });
});
