import { describe, expect, it } from 'vitest';
import { trailDamp } from './post.ts';

describe('trailDamp', () => {
  it('is off at trails 0', () => {
    expect(trailDamp(1 / 60, 0)).toBe(0);
  });

  it('decays by e every trails × 1.2 seconds, whatever the frame rate', () => {
    const at30 = trailDamp(1 / 30, 0.5) ** 30;
    const at60 = trailDamp(1 / 60, 0.5) ** 60;
    expect(at30).toBeCloseTo(at60, 9);
    expect(trailDamp(0.6, 0.5)).toBeCloseTo(Math.exp(-1), 9);
  });

  it('holds the image for a zero step', () => {
    expect(trailDamp(0, 0.35)).toBe(1);
  });
});
