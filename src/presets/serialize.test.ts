import { describe, expect, it } from 'vitest';
import { GLOW_META, TEST_DEPS } from './fixtures/testCatalog.ts';
import { sanitizePreset } from './sanitize.ts';
import { bundleToJson, parsePreset, parsePresetBundle, presetToJson } from './serialize.ts';
import { PRESET_BUNDLE_FORMAT, PRESET_FORMAT, PRESET_VERSION, type Preset } from './types.ts';

const PRESET: Preset = sanitizePreset(
  {
    name: 'Halo',
    seed: 42,
    layers: [{ uid: 'a', variant: GLOW_META.id, state: { values: { radius: 0.9 } } }],
    palette: { source: 'cover', libraryId: 'ice' },
  },
  TEST_DEPS,
);
const OTHER: Preset = { ...PRESET, name: 'Other', seed: 7 };

const parse = (input: unknown) => parsePreset(input, TEST_DEPS);
const parseBundle = (input: unknown) => parsePresetBundle(input, TEST_DEPS);
const INVALID = { ok: false, error: 'invalid' };
const NEWER = { ok: false, error: 'newer' };

describe('parsePreset', () => {
  it('round-trips through presetToJson', () => {
    expect(parse(presetToJson(PRESET))).toEqual({ ok: true, preset: PRESET });
  });

  it('accepts already-decoded JSON', () => {
    expect(parse(JSON.parse(presetToJson(PRESET)))).toEqual({ ok: true, preset: PRESET });
  });

  it('sanitizes what it parses', () => {
    const result = parse({ format: PRESET_FORMAT, version: 1, name: '  x ', layers: 'none' });
    expect(result).toEqual({
      ok: true,
      preset: sanitizePreset({ name: 'x' }, TEST_DEPS),
    });
  });

  it('rejects text that is not a JSON object', () => {
    for (const input of ['', '{', 'null', '42', '[]', '"text"', '{"format":', undefined, 3]) {
      expect(parse(input)).toEqual(INVALID);
    }
  });

  it('rejects a missing or foreign format tag', () => {
    for (const format of [undefined, 'other', PRESET_BUNDLE_FORMAT]) {
      expect(parse({ ...PRESET, format })).toEqual(INVALID);
    }
  });

  it('rejects a malformed version and refuses a newer one', () => {
    expect(parse({ ...PRESET, version: '1' })).toEqual(INVALID);
    expect(parse({ ...PRESET, version: 999 })).toEqual(NEWER);
    expect(parse(presetToJson({ ...PRESET, version: PRESET_VERSION + 1 }))).toEqual(NEWER);
  });
});

describe('presetToJson', () => {
  it('writes indented JSON', () => {
    expect(presetToJson(PRESET)).toMatch(/^\{\n {2}"format": "visualizer-preset",\n/);
  });
});

describe('parsePresetBundle', () => {
  it('round-trips through bundleToJson', () => {
    expect(parseBundle(bundleToJson([PRESET, OTHER]))).toEqual({
      ok: true,
      presets: [PRESET, OTHER],
    });
    expect(parseBundle(bundleToJson([]))).toEqual({ ok: true, presets: [] });
  });

  it('skips the entries it cannot read', () => {
    const presets = [42, PRESET, { format: 'x' }, { ...OTHER, version: 999 }, presetToJson(OTHER)];
    expect(parseBundle({ format: PRESET_BUNDLE_FORMAT, presets })).toEqual({
      ok: true,
      presets: [PRESET],
    });
  });

  it("reports 'newer' when nothing survives and an entry came from a newer version", () => {
    const newer = { ...PRESET, version: 999 };
    expect(parseBundle({ format: PRESET_BUNDLE_FORMAT, presets: [newer, newer] })).toEqual(NEWER);
    expect(parseBundle({ format: PRESET_BUNDLE_FORMAT, presets: [null, newer] })).toEqual(NEWER);
    expect(parseBundle({ format: PRESET_BUNDLE_FORMAT, presets: [null, 'x'] })).toEqual(INVALID);
  });

  it('rejects an invalid envelope', () => {
    for (const input of [
      '{',
      null,
      [PRESET],
      PRESET,
      presetToJson(PRESET),
      { format: PRESET_BUNDLE_FORMAT },
      { format: PRESET_BUNDLE_FORMAT, presets: {} },
      { format: PRESET_FORMAT, presets: [PRESET] },
    ]) {
      expect(parseBundle(input)).toEqual(INVALID);
    }
  });
});
