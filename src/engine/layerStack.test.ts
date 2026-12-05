import { describe, expect, it } from 'vitest';
import { passScale } from './layerStack.ts';
import { QUALITY_PROFILES } from './quality.ts';

describe('passScale', () => {
  it('multiplies the variant scale by the quality layer scale', () => {
    expect(passScale(1, QUALITY_PROFILES.max)).toBe(1);
    expect(passScale(0.5, QUALITY_PROFILES.max)).toBe(0.5);
    expect(passScale(1, QUALITY_PROFILES.medium)).toBe(0.7);
  });

  it('stays within [0.25, 1]', () => {
    expect(passScale(0.25, QUALITY_PROFILES.low)).toBe(0.25);
    expect(passScale(2, QUALITY_PROFILES.max)).toBe(1);
  });
});
