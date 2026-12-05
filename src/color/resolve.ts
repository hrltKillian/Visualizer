// The one place that turns a preset's palette choice into colours (engine, preset cards, --accent).
import type { PaletteConfig } from '../presets/types.ts';
import { DEFAULT_PALETTE_ID, getPalette } from './palettes.ts';
import type { Palette, ResolvedPalette } from './types.ts';

export function resolvePalette(
  config: PaletteConfig,
  cover: ResolvedPalette | null,
): ResolvedPalette {
  const source = pickSource(config, cover);
  // Stops are copied: the LUT baker caches by array identity, so the result must never change.
  return { stops: [...source.stops], background: source.background, accent: source.accent };
}

/** 'cover' without a thumbnail and 'custom' without colours fall back to the library palette. */
function pickSource(config: PaletteConfig, cover: ResolvedPalette | null): ResolvedPalette {
  const library = libraryPalette(config.libraryId);
  switch (config.source) {
    case 'cover':
      return cover ?? library;
    case 'custom':
      return config.custom ?? library;
    case 'library':
      return library;
  }
}

function libraryPalette(id: string): Palette {
  // palettes.test.ts guarantees DEFAULT_PALETTE_ID exists.
  return (getPalette(id) ?? getPalette(DEFAULT_PALETTE_ID)) as Palette;
}
