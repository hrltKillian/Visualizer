// Test-only catalog: two fake variants, so preset tests never depend on the real, growing catalog.
import type { LayerMeta } from '../../layers/types.ts';
import { defineSchema } from '../../params/schema.ts';
import { DEFAULT_DEPS, type PresetDeps } from '../sanitize.ts';

/** A modulated number and a structural (rebuild) number. */
export const GLOW_META: LayerMeta = {
  id: 'background.testGlow',
  type: 'background',
  label: 'Test glow',
  description: 'Fixture variant.',
  params: defineSchema({
    radius: {
      kind: 'number',
      label: 'Radius',
      min: 0,
      max: 1,
      default: 0.4,
      mod: { source: 'bass', amount: 0.2 },
    },
    count: { kind: 'number', label: 'Count', min: 1, max: 16, default: 4, rebuild: true },
  }),
  render: { scale: 1, msaa: false, depth: false, cost: 1, defaultBlend: 'add', stateful: false },
};

/** A modulated rate, a structural select and a plain toggle. */
export const BARS_META: LayerMeta = {
  id: 'spectrum.testBars',
  type: 'spectrum',
  label: 'Test bars',
  description: 'Fixture variant.',
  params: defineSchema({
    spin: {
      kind: 'rate',
      label: 'Spin',
      min: -1,
      max: 1,
      default: 0.2,
      mod: { source: 'energy', amount: 0.3 },
    },
    shape: {
      kind: 'select',
      label: 'Shape',
      options: [
        { value: 'ring', label: 'Ring' },
        { value: 'line', label: 'Line' },
      ],
      default: 'ring',
      rebuild: true,
    },
    mirror: { kind: 'toggle', label: 'Mirror', default: false },
  }),
  render: { scale: 1, msaa: true, depth: false, cost: 2, defaultBlend: 'screen', stateful: false },
};

const METAS: ReadonlyMap<string, LayerMeta> = new Map(
  [GLOW_META, BARS_META].map((meta) => [meta.id, meta]),
);

/** The fake layers with the real (stable) palette library. */
export const TEST_DEPS: PresetDeps = {
  layer: (id) => METAS.get(id),
  isPaletteId: DEFAULT_DEPS.isPaletteId,
};
