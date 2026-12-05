import { describe, expect, it } from 'vitest';
import { hexToOklab, isHexColor } from './oklab.ts';
import { DEFAULT_PALETTE_ID, getPalette, PALETTES } from './palettes.ts';

describe('curated palettes', () => {
  it('have unique ids, and the default one exists', () => {
    const ids = PALETTES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(getPalette(DEFAULT_PALETTE_ID)?.id).toBe(DEFAULT_PALETTE_ID);
    expect(getPalette('missing')).toBeUndefined();
  });

  it.each(PALETTES)('$id has 3–7 valid stops and valid background and accent', (palette) => {
    expect(palette.name.length).toBeGreaterThan(0);
    expect(palette.stops.length).toBeGreaterThanOrEqual(3);
    expect(palette.stops.length).toBeLessThanOrEqual(7);
    for (const hex of [...palette.stops, palette.background, palette.accent]) {
      expect(isHexColor(hex), hex).toBe(true);
    }
  });

  it.each(PALETTES)('$id background is not brighter than its first stop', (palette) => {
    const background = hexToOklab(palette.background)[0];
    const first = hexToOklab(palette.stops[0] as string)[0];
    expect(background).toBeLessThanOrEqual(first + 0.05);
  });
});
