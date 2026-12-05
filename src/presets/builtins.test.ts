import { describe, expect, it } from 'vitest';
import { getLayerMeta } from '../layers/catalog.ts';
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, getBuiltin } from './builtins.ts';
import { sanitizePreset } from './sanitize.ts';
import { parsePreset } from './serialize.ts';

// Golden files (presetToJson of each builtin): a builtin whose look drifts, through a default
// changed in a variant or in the post/palette schemas, fails here until its fixture is renewed.
const FIXTURES = import.meta.glob<string>('./fixtures/v1-*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function fixturePath(id: string): string {
  return `./fixtures/v1-${id.slice('builtin:'.length)}.json`;
}

describe('built-in presets', () => {
  it('have exactly one golden fixture each', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual(
      BUILTIN_PRESETS.map(({ id }) => fixturePath(id)).sort(),
    );
  });

  it.each(BUILTIN_PRESETS)('$id parses back from its fixture', ({ id, preset }) => {
    expect(parsePreset(FIXTURES[fixturePath(id)])).toEqual({ ok: true, preset });
  });

  it.each(BUILTIN_PRESETS)('$id is a sanitize fixed point', ({ preset }) => {
    expect(sanitizePreset(preset)).toEqual(preset);
  });

  it.each(BUILTIN_PRESETS)('$id stacks 2 to 4 known layers', ({ preset }) => {
    expect(preset.layers.length).toBeGreaterThanOrEqual(2);
    expect(preset.layers.length).toBeLessThanOrEqual(4);
    for (const layer of preset.layers) expect(getLayerMeta(layer.variant)).toBeDefined();
  });

  it('have unique ids and names', () => {
    expect(new Set(BUILTIN_PRESETS.map(({ id }) => id)).size).toBe(BUILTIN_PRESETS.length);
    expect(new Set(BUILTIN_PRESETS.map(({ preset }) => preset.name)).size).toBe(
      BUILTIN_PRESETS.length,
    );
  });

  it('look up by id, the default included', () => {
    expect(getBuiltin(DEFAULT_PRESET_ID)).toBeDefined();
    for (const { id, preset } of BUILTIN_PRESETS) expect(getBuiltin(id)).toBe(preset);
    expect(getBuiltin('builtin:missing')).toBeUndefined();
  });
});
