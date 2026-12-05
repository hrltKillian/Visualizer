// Manual quality levels (plan §7.2): resolution caps and per-layer budgets, default Max.
import type { QualityLevel, QualityProfile } from './types.ts';

export const QUALITY_PROFILES: Readonly<Record<QualityLevel, QualityProfile>> = {
  max: {
    level: 'max',
    dprCap: 2,
    maxPixels: 8.3e6,
    layerScale: 1,
    msaa: 4,
    particles: 1,
    raySteps: 96,
    meshDetail: 1,
  },
  high: {
    level: 'high',
    dprCap: 1.75,
    maxPixels: 6e6,
    layerScale: 0.85,
    msaa: 4,
    particles: 0.5,
    raySteps: 72,
    meshDetail: 0.75,
  },
  medium: {
    level: 'medium',
    dprCap: 1.5,
    maxPixels: 4e6,
    layerScale: 0.7,
    msaa: 2,
    particles: 0.25,
    raySteps: 56,
    meshDetail: 0.5,
  },
  low: {
    level: 'low',
    dprCap: 1,
    maxPixels: 2e6,
    layerScale: 0.5,
    msaa: 0,
    particles: 0.125,
    raySteps: 40,
    meshDetail: 0.35,
  },
};

/** WebGL2 has no compute shaders: particle layers emulate them and are capped at this count. */
export const WEBGL2_MAX_PARTICLES = 32768;

/**
 * Pixel ratio for a canvas of cssWidth × cssHeight CSS pixels: the device ratio, capped by the
 * profile's DPR cap and by its pixel budget (so a 5K window at Max stays near 8.3 Mpx).
 */
export function effectivePixelRatio(
  dpr: number,
  cssWidth: number,
  cssHeight: number,
  profile: QualityProfile,
): number {
  const area = cssWidth * cssHeight;
  const budget = area > 0 ? Math.sqrt(profile.maxPixels / area) : Number.POSITIVE_INFINITY;
  return Math.min(dpr, profile.dprCap, budget);
}
