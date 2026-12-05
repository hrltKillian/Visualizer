import { describe, expect, it } from 'vitest';
import { effectivePixelRatio, QUALITY_PROFILES, WEBGL2_MAX_PARTICLES } from './quality.ts';
import { QUALITY_LEVELS } from './types.ts';

describe('QUALITY_PROFILES', () => {
  it('matches the plan table (§7.2)', () => {
    const rows = QUALITY_LEVELS.map((level) => {
      const p = QUALITY_PROFILES[level];
      return [p.dprCap, p.maxPixels, p.layerScale, p.msaa, p.particles, p.raySteps, p.meshDetail];
    });
    expect(rows).toEqual([
      [2, 8.3e6, 1, 4, 1, 96, 1],
      [1.75, 6e6, 0.85, 4, 0.5, 72, 0.75],
      [1.5, 4e6, 0.7, 2, 0.25, 56, 0.5],
      [1, 2e6, 0.5, 0, 0.125, 40, 0.35],
    ]);
  });

  it('labels each profile with its own level', () => {
    for (const level of QUALITY_LEVELS) expect(QUALITY_PROFILES[level].level).toBe(level);
  });

  it('caps WebGL2 particles at 32k', () => {
    expect(WEBGL2_MAX_PARTICLES).toBe(32768);
  });
});

describe('effectivePixelRatio', () => {
  const max = QUALITY_PROFILES.max;

  it('keeps the device ratio when it is under every cap', () => {
    expect(effectivePixelRatio(1, 1280, 720, max)).toBe(1);
  });

  it('caps the device ratio at the profile DPR cap', () => {
    expect(effectivePixelRatio(3, 800, 600, max)).toBe(2);
    expect(effectivePixelRatio(2, 800, 600, QUALITY_PROFILES.low)).toBe(1);
  });

  it('caps the drawing buffer at the pixel budget', () => {
    // 2560×1440 CSS at DPR 2 would be 14.7 Mpx: the ratio shrinks to land on 8.3 Mpx.
    const ratio = effectivePixelRatio(2, 2560, 1440, max);
    expect(ratio).toBeLessThan(2);
    expect(2560 * 1440 * ratio * ratio).toBeCloseTo(8.3e6, -2);
  });

  it('stays finite for an empty host', () => {
    expect(effectivePixelRatio(2, 0, 0, max)).toBe(2);
  });
});
