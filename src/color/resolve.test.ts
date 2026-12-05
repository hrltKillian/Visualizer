import { describe, expect, it } from 'vitest';
import type { PaletteConfig } from '../presets/types.ts';
import { DEFAULT_PALETTE_ID, getPalette } from './palettes.ts';
import { resolvePalette } from './resolve.ts';
import type { ResolvedPalette } from './types.ts';

const COVER: ResolvedPalette = {
  stops: ['#000000', '#336699', '#ffffff'],
  background: '#010101',
  accent: '#336699',
};
const CUSTOM = {
  stops: ['#100000', '#800000', '#ff8080'],
  background: '#080000',
  accent: '#ff0000',
};

function config(patch: Partial<PaletteConfig>): PaletteConfig {
  return {
    source: 'library',
    libraryId: 'ice',
    custom: null,
    state: { values: {}, mods: {} },
    ...patch,
  };
}

function colours(id: string): ResolvedPalette {
  const { stops, background, accent } = getPalette(id) ?? COVER;
  return { stops, background, accent };
}

describe('resolvePalette', () => {
  it('returns the library palette, or the default one for an unknown id', () => {
    expect(resolvePalette(config({}), COVER)).toEqual(colours('ice'));
    expect(resolvePalette(config({ libraryId: 'gone' }), null)).toEqual(
      colours(DEFAULT_PALETTE_ID),
    );
  });

  it('uses the cover palette, or the library one without a thumbnail', () => {
    expect(resolvePalette(config({ source: 'cover' }), COVER)).toEqual(COVER);
    expect(resolvePalette(config({ source: 'cover' }), null)).toEqual(colours('ice'));
  });

  it('uses the custom colours, or the library ones when there are none', () => {
    expect(resolvePalette(config({ source: 'custom', custom: CUSTOM }), COVER)).toEqual(CUSTOM);
    expect(resolvePalette(config({ source: 'custom' }), COVER)).toEqual(colours('ice'));
  });

  it('returns a fresh object with copied stops and nothing else', () => {
    const resolved = resolvePalette(config({ source: 'cover' }), COVER);
    expect(Object.keys(resolved).sort()).toEqual(['accent', 'background', 'stops']);
    expect(resolved).not.toBe(COVER);
    expect(resolved.stops).not.toBe(COVER.stops);
    expect(resolvePalette(config({}), null).stops).not.toBe(getPalette('ice')?.stops);
  });
});
