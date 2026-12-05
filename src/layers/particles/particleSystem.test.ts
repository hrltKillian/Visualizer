import { describe, expect, it } from 'vitest';
import { QUALITY_PROFILES, WEBGL2_MAX_PARTICLES } from '../../engine/quality.ts';
import { particleCount } from './particleSystem.ts';

const BUDGET = 262144;

describe('particleCount', () => {
  it('scales the budget by the quality share on WebGPU', () => {
    expect(particleCount(BUDGET, QUALITY_PROFILES.max, 'webgpu')).toBe(BUDGET);
    expect(particleCount(BUDGET, QUALITY_PROFILES.low, 'webgpu')).toBe(BUDGET / 8);
  });

  it('caps WebGL2 at its particle limit', () => {
    expect(particleCount(BUDGET, QUALITY_PROFILES.max, 'webgl2')).toBe(WEBGL2_MAX_PARTICLES);
    expect(particleCount(1000, QUALITY_PROFILES.max, 'webgl2')).toBe(1000);
  });

  it('keeps at least one particle', () => {
    expect(particleCount(1, QUALITY_PROFILES.low, 'webgpu')).toBe(1);
  });
});
