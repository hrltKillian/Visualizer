// spectrum.radialBars ("Halo Bars"): 128 capsules on a ring (64 bands mirrored), HDR tips and an
// inner fresnel disc that punches on hits.
import { defineSchema } from '../../params/schema.ts';
import type { LayerMeta } from '../types.ts';

export const RADIAL_BARS_PARAMS = defineSchema({
  barLength: {
    kind: 'number',
    label: 'Bar length',
    min: 0,
    max: 0.5,
    step: 0.01,
    default: 0.2,
    mod: { source: 'level', amount: 0.2 },
  },
  radius: {
    kind: 'number',
    label: 'Radius',
    min: 0.15,
    max: 0.6,
    step: 0.01,
    default: 0.32,
    mod: { source: 'bass', amount: 0.12 },
  },
  discGlow: {
    kind: 'number',
    label: 'Disc glow',
    hint: 'Brightness of the inner disc.',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.12,
    safety: 'lum',
    mod: { source: 'kick', amount: 0.55 },
  },
  tipBoost: {
    kind: 'number',
    label: 'Tip boost',
    hint: 'Extra glow at the bar tips.',
    min: 0,
    max: 3,
    step: 0.01,
    default: 1.2,
    mod: { source: 'hat', amount: 0.3 },
  },
  spin: {
    kind: 'rate',
    label: 'Spin',
    hint: 'Turns per second.',
    min: -0.05,
    max: 0.05,
    default: 0.005,
    mod: { source: 'energy', amount: 0.2 },
  },
  colorPos: {
    kind: 'number',
    label: 'Color position',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.45,
    mod: { source: 'brightness', amount: 0.25 },
  },
  tilt: {
    kind: 'number',
    label: 'Tilt',
    hint: 'Leans the ring back in 3D (radians); its axis drifts slowly.',
    advanced: true,
    min: 0,
    max: 0.7,
    step: 0.01,
    default: 0.25,
  },
});

export const RADIAL_BARS_META = {
  id: 'spectrum.radialBars',
  type: 'spectrum',
  label: 'Halo Bars',
  description: 'A ring of glowing spectrum capsules around a disc that punches on hits.',
  params: RADIAL_BARS_PARAMS,
  render: { scale: 1, msaa: true, depth: false, cost: 1, defaultBlend: 'add', stateful: false },
} as const satisfies LayerMeta;
