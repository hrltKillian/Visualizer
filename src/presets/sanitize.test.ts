import { describe, expect, it } from 'vitest';
import { MAX_LAYERS } from '../../shared/limits.ts';
import { PALETTE_SCHEMA } from '../color/palette.params.ts';
import { DEFAULT_PALETTE_ID } from '../color/palettes.ts';
import { POST_SCHEMA } from '../engine/post.params.ts';
import { fullSchema } from '../layers/catalog.ts';
import { defaultState } from '../params/schema.ts';
import { BARS_META, GLOW_META, TEST_DEPS } from './fixtures/testCatalog.ts';
import { DEFAULT_DEPS, defaultLayerConfig, isRecord, sanitizePreset } from './sanitize.ts';
import { PRESET_FORMAT, PRESET_VERSION, type Preset } from './types.ts';

const sanitize = (raw: unknown): Preset => sanitizePreset(raw, TEST_DEPS);
const GLOW = GLOW_META.id;
const BARS = BARS_META.id;

const EMPTY_PRESET: Preset = {
  format: PRESET_FORMAT,
  version: PRESET_VERSION,
  name: 'Untitled',
  seed: 1,
  layers: [],
  post: defaultState(POST_SCHEMA),
  palette: {
    source: 'library',
    libraryId: DEFAULT_PALETTE_ID,
    custom: null,
    state: defaultState(PALETTE_SCHEMA),
  },
};

const CUSTOM = {
  stops: ['#000000', '#7f00ff', '#ffffff'],
  background: '#050505',
  accent: '#ff00aa',
};

/** Every field set and valid: sanitize must keep it as is. */
const VALID: Preset = {
  format: PRESET_FORMAT,
  version: PRESET_VERSION,
  name: 'Neon rings',
  seed: 4_000_000_000,
  layers: [
    {
      uid: 'bg',
      variant: GLOW,
      enabled: true,
      state: {
        values: { opacity: 0.8, blend: 'screen', paletteShift: 0.1, radius: 0.7, count: 6 },
        mods: {
          radius: { source: 'kick', amount: -0.5 },
          opacity: { source: 'level', amount: 0.2 },
        },
      },
    },
    {
      uid: 'fg',
      variant: BARS,
      enabled: false,
      state: {
        values: {
          opacity: 1,
          blend: 'add',
          paletteShift: 0,
          spin: -0.5,
          shape: 'line',
          mirror: true,
        },
        mods: { spin: { source: 'none', amount: 0 } },
      },
    },
  ],
  post: { ...defaultState(POST_SCHEMA), values: { ...defaultState(POST_SCHEMA).values, grain: 0 } },
  palette: {
    source: 'custom',
    libraryId: 'ice',
    custom: CUSTOM,
    state: defaultState(PALETTE_SCHEMA),
  },
};

const layersOf = (layers: unknown): Preset['layers'] => sanitize({ layers }).layers;
const uidsOf = (layers: unknown[]): string[] => layersOf(layers).map((layer) => layer.uid);
const paletteOf = (palette: unknown): Preset['palette'] => sanitize({ palette }).palette;

const GARBAGE: unknown[] = [
  undefined,
  null,
  42,
  'preset',
  true,
  [],
  [VALID],
  {},
  { format: 3, version: 'x', name: 7, seed: 'big', layers: {}, post: [], palette: 'ice' },
  { layers: [null, 1, 'x', [], { variant: 3 }, { variant: 'background.nope' }] },
  { palette: { source: 'custom', libraryId: 5, custom: { stops: 'red' }, state: 1 } },
];

describe('sanitizePreset', () => {
  it('turns garbage into a valid preset', () => {
    for (const raw of GARBAGE) expect(sanitize(raw)).toEqual(EMPTY_PRESET);
  });

  it('keeps a valid preset unchanged', () => {
    expect(sanitize(VALID)).toEqual(VALID);
  });

  it('is a fixed point, also through JSON', () => {
    const messy = {
      name: `  ${'n'.repeat(80)}`,
      seed: -3,
      layers: [{ variant: GLOW, uid: 'x', state: { values: { radius: 9, count: 'many' } } }, {}],
      post: { values: { exposure: -1 }, mods: { bloomStrength: { source: 'nope', amount: 5 } } },
      palette: { source: 'cover', libraryId: 'gone', state: { values: { flash: 3 } } },
    };
    for (const raw of [...GARBAGE, VALID, messy]) {
      const once = sanitize(raw);
      expect(sanitize(once)).toEqual(once);
      expect(sanitize(JSON.parse(JSON.stringify(once)))).toEqual(once);
    }
  });

  it('never aliases its input', () => {
    const raw = structuredClone(VALID);
    const preset = sanitize(raw);
    raw.palette.custom?.stops.push('#123456');
    (raw.layers[0] as Preset['layers'][number]).state.values.radius = 0.1;
    raw.post.values.grain = 0.2;
    expect(preset).toEqual(VALID);
  });

  it('always writes the current format and version', () => {
    expect(sanitize({ format: 'old', version: 0 })).toMatchObject({
      format: PRESET_FORMAT,
      version: PRESET_VERSION,
    });
  });

  it('sanitizes post and palette states against their schemas', () => {
    const preset = sanitize({
      post: { values: { exposure: 99 } },
      palette: { state: { values: { flash: -1 } } },
    });
    expect(preset.post.values.exposure).toBe(POST_SCHEMA.exposure.max);
    expect(preset.palette.state.values.flash).toBe(PALETTE_SCHEMA.flash.min);
  });

  it('uses the real catalogs by default', () => {
    expect(sanitizePreset({ layers: [{ variant: GLOW }] }).layers).toEqual([]);
    expect(DEFAULT_DEPS.isPaletteId(DEFAULT_PALETTE_ID)).toBe(true);
  });
});

describe('sanitizePreset: name', () => {
  it('trims and caps the name at 60 characters', () => {
    expect(sanitize({ name: '  Halo  ' }).name).toBe('Halo');
    expect(sanitize({ name: 'x'.repeat(61) }).name).toBe('x'.repeat(60));
    // A cut that ends on a space is trimmed again.
    expect(sanitize({ name: `${'x'.repeat(59)} tail` }).name).toBe('x'.repeat(59));
  });

  it('counts an emoji as one character and never splits it', () => {
    const name = sanitize({ name: '🎵'.repeat(61) }).name;
    expect(Array.from(name)).toEqual(Array(60).fill('🎵'));
  });

  it('defaults blank and non-string names', () => {
    for (const name of ['', '   ', 3, null, ['a']])
      expect(sanitize({ name }).name).toBe('Untitled');
  });
});

describe('sanitizePreset: seed', () => {
  it('keeps uint32 integers', () => {
    for (const seed of [0, 1, 123, 0xffff_ffff]) expect(sanitize({ seed }).seed).toBe(seed);
  });

  it('defaults anything else to 1', () => {
    for (const seed of [-1, 1.5, 2 ** 32, Number.NaN, '7', null, true]) {
      expect(sanitize({ seed }).seed).toBe(1);
    }
  });
});

describe('sanitizePreset: layers', () => {
  it('drops unknown variants and malformed entries', () => {
    const layers = layersOf([
      { variant: 'background.nope', uid: 'a' },
      null,
      'spectrum.testBars',
      { uid: 'b' },
      { variant: BARS, uid: 'c' },
    ]);
    expect(layers.map((layer) => [layer.uid, layer.variant])).toEqual([['c', BARS]]);
  });

  it('fills a bare layer with the defaults of its full schema', () => {
    expect(layersOf([{ variant: GLOW, uid: 'a' }])).toEqual([defaultLayerConfig(GLOW_META, 'a')]);
    // The common blend default comes from the variant's render hints.
    expect(layersOf([{ variant: BARS }])[0]?.state.values.blend).toBe('screen');
  });

  it('keeps enabled booleans and defaults the rest to true', () => {
    const layers = layersOf([
      { variant: GLOW, enabled: false },
      { variant: GLOW, enabled: 'false' },
      { variant: GLOW },
    ]);
    expect(layers.map((layer) => layer.enabled)).toEqual([false, true, true]);
  });

  it(`keeps at most ${MAX_LAYERS} known layers, bottom first`, () => {
    const raw = Array.from({ length: MAX_LAYERS + 3 }, (_, i) => ({ variant: GLOW, uid: `u${i}` }));
    const uids = uidsOf([{ variant: 'background.nope' }, ...raw]);
    expect(uids).toEqual(raw.slice(0, MAX_LAYERS).map((layer) => layer.uid));
  });

  it('regenerates missing, malformed and duplicate uids', () => {
    const uids = uidsOf([
      { variant: GLOW, uid: 'a' },
      { variant: GLOW, uid: 'a' },
      { variant: GLOW },
      { variant: GLOW, uid: '' },
      { variant: GLOW, uid: 5 },
    ]);
    expect(uids).toEqual(['a', 'l1', 'l2', 'l3', 'l4']);
  });

  it('keeps explicit uids and steers generated ones around them', () => {
    expect(uidsOf([{ variant: GLOW }, { variant: GLOW }, { variant: GLOW, uid: 'l1' }])).toEqual([
      'l0',
      'l2',
      'l1',
    ]);
  });
});

describe('sanitizePreset: palette', () => {
  it('keeps known sources and library ids', () => {
    expect(paletteOf({ source: 'cover', libraryId: 'ice' })).toMatchObject({
      source: 'cover',
      libraryId: 'ice',
    });
  });

  it('falls back to the library and the default palette', () => {
    expect(paletteOf({ source: 'youtube', libraryId: 'gone' })).toMatchObject({
      source: 'library',
      libraryId: DEFAULT_PALETTE_ID,
    });
  });

  it('keeps a valid custom palette, lower-cased', () => {
    const custom = {
      stops: ['#ABCDEF', '#000000', '#FfFfFf'],
      background: '#0A0A0A',
      accent: '#FF00FF',
    };
    expect(paletteOf({ custom }).custom).toEqual({
      stops: ['#abcdef', '#000000', '#ffffff'],
      background: '#0a0a0a',
      accent: '#ff00ff',
    });
  });

  it('drops the whole custom palette when any part is invalid', () => {
    const stops = (count: number): string[] => Array(count).fill('#101010');
    for (const bad of [
      { ...CUSTOM, stops: stops(2) },
      { ...CUSTOM, stops: stops(8) },
      { ...CUSTOM, stops: ['#000000', '#7f00ff', 'white'] },
      { ...CUSTOM, stops: ['#000000', '#7f00ff', '#fff'] },
      { ...CUSTOM, stops: 'red' },
      { ...CUSTOM, background: '#12345' },
      { ...CUSTOM, accent: undefined },
      'custom',
    ]) {
      expect(paletteOf({ custom: bad }).custom).toBeNull();
    }
    expect(paletteOf({ custom: { ...CUSTOM, stops: stops(7) } }).custom?.stops).toHaveLength(7);
  });

  it("only keeps the 'custom' source with valid custom colours", () => {
    expect(paletteOf({ source: 'custom', custom: CUSTOM }).source).toBe('custom');
    expect(paletteOf({ source: 'custom', custom: { ...CUSTOM, stops: [] } })).toMatchObject({
      source: 'library',
      custom: null,
    });
  });
});

describe('defaultLayerConfig', () => {
  it('builds an enabled layer with the full schema defaults', () => {
    expect(defaultLayerConfig(BARS_META, 'x')).toEqual({
      uid: 'x',
      variant: BARS,
      enabled: true,
      state: defaultState(fullSchema(BARS_META)),
    });
  });
});

describe('isRecord', () => {
  it('accepts plain objects only', () => {
    expect(isRecord({})).toBe(true);
    for (const raw of [null, undefined, [], 'x', 1]) expect(isRecord(raw)).toBe(false);
  });
});
