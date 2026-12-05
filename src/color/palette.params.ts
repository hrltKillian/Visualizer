// Living colours: ordinary modulatable params over the shared palette (no separate subsystem).
import { defineSchema } from '../params/schema.ts';

export const PALETTE_SCHEMA = defineSchema({
  shift: {
    kind: 'number',
    label: 'Shift',
    hint: 'Position along the palette: dark sounds sit low, bright sounds high.',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0,
    mod: { source: 'brightness', amount: 0.2 },
  },
  drift: {
    kind: 'rate',
    label: 'Drift',
    hint: 'Palette cycles per minute; snares give it a smooth step.',
    min: 0,
    max: 2,
    default: 0.3,
    mod: { source: 'snare', amount: 0.3 },
  },
  hueShift: {
    kind: 'rate',
    label: 'Hue rotation',
    // Opt-in (0 by default): any steady rotation drifts every palette away from its identity
    // (Ice turns pink within a minute), so presets enable it deliberately.
    hint: 'Degrees per second around the colour wheel (OKLCh): the hue leaves the palette.',
    advanced: true,
    min: -30,
    max: 30,
    default: 0,
  },
  spread: {
    kind: 'number',
    label: 'Spread',
    hint: 'How much of the palette one gradient covers.',
    advanced: true,
    min: 0.5,
    max: 2,
    step: 0.01,
    default: 1,
  },
  saturation: {
    kind: 'number',
    label: 'Saturation',
    min: 0,
    max: 1.5,
    step: 0.01,
    default: 1,
  },
  brightness: {
    kind: 'number',
    label: 'Brightness',
    min: 0.5,
    max: 2,
    step: 0.01,
    default: 1,
    safety: 'lum',
    mod: { source: 'level', amount: 0.1 },
  },
  flash: {
    kind: 'number',
    label: 'Flash',
    hint: 'Brief exposure lift on hits (flash-limited to 3 per second).',
    min: 0,
    max: 0.6,
    step: 0.01,
    default: 0,
    safety: 'lum',
    mod: { source: 'kick', amount: 0.25 },
  },
});
