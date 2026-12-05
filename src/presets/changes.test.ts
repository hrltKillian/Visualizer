import { describe, expect, it } from 'vitest';
import { classifyChange } from './changes.ts';
import { BARS_META, GLOW_META, TEST_DEPS } from './fixtures/testCatalog.ts';
import { defaultLayerConfig, sanitizePreset } from './sanitize.ts';
import type { LayerConfig, Preset } from './types.ts';

const BASE: Preset = sanitizePreset(
  {
    name: 'Base',
    seed: 7,
    layers: [
      { uid: 'a', variant: GLOW_META.id },
      { uid: 'b', variant: BARS_META.id },
    ],
  },
  TEST_DEPS,
);

const layer = (preset: Preset, index: number): LayerConfig => preset.layers[index] as LayerConfig;

/** A deep copy of BASE with one edit applied. */
function edit(change: (preset: Preset) => void): Preset {
  const next = structuredClone(BASE);
  change(next);
  return next;
}

const classify = (next: Preset): string => classifyChange(BASE, next, TEST_DEPS);

describe('classifyChange', () => {
  it("is 'structure' without a previous preset", () => {
    expect(classifyChange(null, BASE, TEST_DEPS)).toBe('structure');
  });

  it("is 'none' for the same look", () => {
    expect(classify(BASE)).toBe('none');
    expect(classify(structuredClone(BASE))).toBe('none');
    expect(classify(edit((p) => Object.assign(p, { name: 'Renamed' })))).toBe('none');
    // Key order is not part of the look.
    const reversed = (p: Preset) =>
      Object.assign(p.post, {
        values: Object.fromEntries(Object.entries(p.post.values).reverse()),
      });
    expect(classify(edit(reversed))).toBe('none');
  });

  it("is 'values' when only params, mods, post or palette change", () => {
    const edits: ((preset: Preset) => void)[] = [
      (p) => Object.assign(layer(p, 0).state.values, { opacity: 0.5 }),
      (p) => Object.assign(layer(p, 0).state.values, { radius: 0.9 }),
      (p) => Object.assign(layer(p, 1).state.values, { mirror: true }),
      (p) => Object.assign(layer(p, 0).state.mods, { radius: { source: 'kick', amount: 0.2 } }),
      (p) => Object.assign(layer(p, 1).state.mods, { opacity: { source: 'level', amount: 0.1 } }),
      (p) => Object.assign(p.post.values, { grain: 0 }),
      (p) => Object.assign(p.post.mods, { trails: { source: 'energy', amount: 0.1 } }),
      (p) => Object.assign(p.palette, { libraryId: 'ice' }),
      (p) => Object.assign(p.palette, { source: 'cover' }),
      (p) => Object.assign(p.palette.state.values, { shift: 0.5 }),
    ];
    for (const change of edits) expect(classify(edit(change))).toBe('values');
  });

  it("is 'structure' when the layer stack, the seed or a rebuild param changes", () => {
    const edits: ((preset: Preset) => void)[] = [
      (p) => Object.assign(p, { seed: 8 }),
      (p) => p.layers.reverse(),
      (p) => p.layers.pop(),
      (p) => p.layers.push(defaultLayerConfig(GLOW_META, 'c')),
      (p) => Object.assign(layer(p, 0), { uid: 'z' }),
      (p) => Object.assign(layer(p, 1), { enabled: false }),
      (p) => Object.assign(layer(p, 0), defaultLayerConfig(BARS_META, 'a')),
      (p) => Object.assign(layer(p, 0).state.values, { count: 8 }),
      (p) => Object.assign(layer(p, 1).state.values, { shape: 'line' }),
    ];
    for (const change of edits) expect(classify(edit(change))).toBe('structure');
  });
});
