import { describe, expect, it } from 'vitest';
import { gradeExposure, MAX_EXPOSURE_LIFT } from './post.ts';

describe('gradeExposure', () => {
  it('lifts the exposure by 0.35 per unit of flash', () => {
    expect(gradeExposure(1, 1, 0.5)).toBeCloseTo(1.175, 6);
  });

  it('caps the flash at 0.6', () => {
    expect(gradeExposure(2, 1, 1)).toBeCloseTo(gradeExposure(2, 1, 0.6), 6);
  });

  it('never lifts more than +0.5 stop over the base exposure', () => {
    expect(gradeExposure(1, 1.9, 0.6)).toBeCloseTo(MAX_EXPOSURE_LIFT, 6);
    expect(MAX_EXPOSURE_LIFT).toBeCloseTo(2 ** 0.5, 9);
  });

  it('passes an unmodulated, flash-free exposure through', () => {
    expect(gradeExposure(0.8, 0.8, 0)).toBe(0.8);
  });
});
