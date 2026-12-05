// User/session settings (NOT part of presets). The Settings type is DERIVED from this schema.
import { AV_OFFSET_MS } from '../../shared/limits.ts';
import { QUALITY_LEVELS } from '../engine/types.ts';
import { PROFILE_IDS } from '../features/types.ts';
import { defineSchema, selectOptions } from '../params/schema.ts';
import type { ValuesOf } from '../params/types.ts';

export const SETTINGS_SCHEMA = defineSchema({
  profile: {
    kind: 'select',
    label: 'Profile',
    hint: 'How the music is read: Auto calibrates from the whole track.',
    options: selectOptions(PROFILE_IDS, {
      auto: 'Auto',
      electronic: 'Electronic',
      hiphop: 'Hip-hop',
      rockpop: 'Rock/Pop',
      calm: 'Calm',
    }),
    default: 'auto',
  },
  intensity: {
    kind: 'number',
    label: 'Intensity',
    hint: 'Visual boldness: glow and bloom.',
    min: 0,
    max: 2,
    step: 0.01,
    default: 1,
  },
  reactivity: {
    kind: 'number',
    label: 'Reactivity',
    hint: 'Multiplies every audio modulation.',
    min: 0,
    max: 2,
    step: 0.01,
    default: 1,
  },
  speed: {
    kind: 'number',
    label: 'Speed',
    hint: 'Scales motion and every rate parameter.',
    min: 0,
    max: 2,
    step: 0.01,
    default: 1,
  },
  quality: {
    kind: 'select',
    label: 'Quality',
    options: selectOptions(QUALITY_LEVELS, {
      max: 'Max',
      high: 'High',
      medium: 'Medium',
      low: 'Low',
    }),
    default: 'max',
  },
  fpsCap: {
    kind: 'select',
    label: 'Frame rate',
    advanced: true,
    options: selectOptions(['60', 'display'] as const, { '60': '60 fps', display: 'Display rate' }),
    default: '60',
  },
  volume: {
    kind: 'number',
    label: 'Volume',
    advanced: true,
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.8,
  },
  avOffsetMs: {
    kind: 'number',
    label: 'AV offset (ms)',
    hint: 'Positive = visuals later. Alt+←/→ nudges by 10 ms.',
    advanced: true,
    min: -AV_OFFSET_MS,
    max: AV_OFFSET_MS,
    step: 1,
    default: 0,
  },
  reducedMotion: {
    kind: 'select',
    label: 'Reduced motion',
    advanced: true,
    options: selectOptions(['system', 'on', 'off'] as const, {
      system: 'Follow system',
      on: 'On',
      off: 'Off',
    }),
    default: 'system',
  },
  debug: { kind: 'toggle', label: 'Debug', advanced: true, default: false },
});

export type Settings = ValuesOf<typeof SETTINGS_SCHEMA>;
