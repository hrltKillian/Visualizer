// spectrum.ringWave: a razor-thin closed curve whose radius is the mirrored spectrum, with echo
// rings expanding from each recent trigger event.
import { defineSchema, selectOptions } from '../../params/schema.ts';
import { triggerParam } from '../trigger.params.ts';
import type { LayerMeta } from '../types.ts';

/** Mirror folds around the circle (the option index i gives 2^i folds). */
export const RING_SYMMETRIES = ['1', '2', '4'] as const;

export const RING_WAVE_PARAMS = defineSchema({
  amplitude: {
    kind: 'number',
    label: 'Amplitude',
    hint: 'How far the spectrum pushes the curve out.',
    min: 0,
    max: 0.6,
    step: 0.01,
    default: 0.16,
    mod: { source: 'level', amount: 0.35 },
  },
  radius: {
    kind: 'number',
    label: 'Radius',
    min: 0.1,
    max: 0.8,
    step: 0.01,
    default: 0.38,
    mod: { source: 'bass', amount: 0.1 },
  },
  lineWidth: {
    kind: 'number',
    label: 'Line width',
    hint: 'Reference pixels (1080p short side).',
    min: 0.5,
    max: 8,
    step: 0.1,
    default: 1.6,
    mod: { source: 'high', amount: 0.25 },
  },
  rotation: {
    kind: 'rate',
    label: 'Rotation',
    hint: 'Turns per second.',
    min: -0.1,
    max: 0.1,
    default: 0.02,
    mod: { source: 'energy', amount: 0.2 },
  },
  trigger: triggerParam('kick'),
  echoes: {
    kind: 'number',
    label: 'Echoes',
    hint: 'Rings kept from the latest events (0 = off).',
    min: 0,
    max: 8,
    step: 1,
    default: 4,
  },
  symmetry: {
    kind: 'select',
    label: 'Symmetry',
    options: selectOptions(RING_SYMMETRIES, { '1': 'Mirror', '2': '2-fold', '4': '4-fold' }),
    default: '1',
  },
});

export const RING_WAVE_META = {
  id: 'spectrum.ringWave',
  type: 'spectrum',
  label: 'Ring Wave',
  description: 'A thin glowing spectrum curve; echo rings expand on each hit.',
  params: RING_WAVE_PARAMS,
  render: { scale: 1, msaa: false, depth: false, cost: 1, defaultBlend: 'add', stateful: false },
} as const satisfies LayerMeta;
