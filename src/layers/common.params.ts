// Params every layer has, merged in front of each variant's own params (see catalog.fullSchema).
import { defineSchema, selectOptions } from '../params/schema.ts';
import { BLEND_MODES } from './types.ts';

export const COMMON_LAYER_PARAMS = defineSchema({
  opacity: {
    kind: 'number',
    label: 'Opacity',
    min: 0,
    max: 1,
    step: 0.01,
    default: 1,
    safety: 'lum',
  },
  blend: {
    kind: 'select',
    label: 'Blend',
    options: selectOptions(BLEND_MODES, {
      normal: 'Normal',
      add: 'Add',
      screen: 'Screen',
      multiply: 'Multiply',
      lighten: 'Lighten',
    }),
    // Placeholder: fullSchema() replaces it with the variant's render.defaultBlend.
    default: 'normal',
  },
  paletteShift: {
    kind: 'number',
    label: 'Palette shift',
    hint: 'Offsets this layer along the shared palette.',
    advanced: true,
    min: 0,
    max: 1,
    step: 0.01,
    default: 0,
  },
});
