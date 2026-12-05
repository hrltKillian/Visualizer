// particles.kickBursts: every accepted trigger event fires a spherical shell of sparks that drag,
// curl and cool through the palette (GPU compute).
import { defineSchema } from '../../params/schema.ts';
import { triggerParam } from '../trigger.params.ts';
import type { LayerMeta } from '../types.ts';

export const KICK_BURSTS_PARAMS = defineSchema({
  // A burst lights a large area at once: it reads the flash-kept events.
  trigger: triggerParam('kick', 'lum'),
  burst: {
    kind: 'number',
    label: 'Burst size',
    hint: 'Share of the particle budget fired by a full-strength hit.',
    min: 0.02,
    max: 0.5,
    step: 0.01,
    default: 0.045,
  },
  speed: {
    kind: 'number',
    label: 'Speed',
    hint: 'Launch speed, in half short sides per second.',
    min: 0,
    max: 3,
    step: 0.01,
    default: 1.8,
    mod: { source: 'energy', amount: 0.3 },
  },
  drag: {
    kind: 'number',
    label: 'Drag',
    hint: 'Per-second damping: high values make the shell hang.',
    min: 0,
    max: 6,
    step: 0.01,
    default: 1.8,
  },
  life: {
    kind: 'number',
    label: 'Life',
    hint: 'Average spark lifetime, seconds.',
    min: 0.2,
    max: 4,
    step: 0.01,
    default: 1.2,
  },
  turbulence: {
    kind: 'number',
    label: 'Turbulence',
    hint: 'Curl-noise force bending the sparks.',
    min: 0,
    max: 3,
    step: 0.01,
    default: 0.5,
    mod: { source: 'flux', amount: 0.4 },
  },
  sparkle: {
    kind: 'number',
    label: 'Sparkle',
    hint: 'Twinkling glints.',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.15,
    mod: { source: 'hat', amount: 0.5 },
  },
  size: {
    kind: 'number',
    label: 'Spark size',
    hint: 'Reference pixels (1080p short side).',
    min: 0.5,
    max: 8,
    step: 0.1,
    default: 2,
    mod: { source: 'bass', amount: 0.15 },
  },
});

export const KICK_BURSTS_META = {
  id: 'particles.kickBursts',
  type: 'particles',
  label: 'Kick Bursts',
  description: 'Each hit fires a shell of sparks that drag, curl and fade through the palette.',
  params: KICK_BURSTS_PARAMS,
  render: { scale: 1, msaa: false, depth: false, cost: 2, defaultBlend: 'add', stateful: true },
} as const satisfies LayerMeta;
