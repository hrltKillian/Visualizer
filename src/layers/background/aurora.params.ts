// background.aurora: slow curtains of palette light folding over the palette background.
import { defineSchema } from '../../params/schema.ts';
import type { LayerMeta } from '../types.ts';

export const AURORA_PARAMS = defineSchema({
  warp: {
    kind: 'number',
    label: 'Warp',
    hint: 'How much the curtains fold.',
    min: 0,
    max: 2,
    step: 0.01,
    default: 0.9,
    mod: { source: 'energy', amount: 0.3 },
  },
  brightness: {
    kind: 'number',
    label: 'Brightness',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.3,
    safety: 'lum',
    mod: { source: 'level', amount: 0.15 },
  },
  flow: {
    kind: 'rate',
    label: 'Flow',
    hint: 'Drift speed of the curtains.',
    min: 0,
    max: 0.5,
    default: 0.06,
    mod: { source: 'energy', amount: 0.25 },
  },
  colorPos: {
    kind: 'number',
    label: 'Color position',
    hint: 'Where the curtains sit along the palette.',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.15,
    mod: { source: 'brightness', amount: 0.25 },
  },
  scale: {
    kind: 'number',
    label: 'Scale',
    hint: 'Curtain density: higher is finer.',
    advanced: true,
    min: 0.3,
    max: 3,
    step: 0.01,
    default: 1,
  },
});

export const AURORA_META = {
  id: 'background.aurora',
  type: 'background',
  label: 'Aurora',
  description: 'Slow luminous curtains of palette colour, dim enough for any foreground.',
  params: AURORA_PARAMS,
  render: {
    scale: 0.5,
    msaa: false,
    depth: false,
    cost: 1,
    defaultBlend: 'normal',
    stateful: false,
  },
} as const satisfies LayerMeta;
