import { describe, expect, it } from 'vitest';
import { srgbToLinear } from '../color/oklab.ts';
import { PALETTE_SCHEMA } from '../color/palette.params.ts';
import { FEATURE_IDS, type FeatureId } from '../features/sources.ts';
import { defaultState } from '../params/schema.ts';
import { createPaletteGpu } from './paletteTexture.ts';

const DARK = { stops: ['#000000', '#808080', '#ffffff'], background: '#000000', accent: '#ff0000' };
const LIGHT = {
  stops: ['#202020', '#a0a0a0', '#ffffff'],
  background: '#ffffff',
  accent: '#0000ff',
};

const silent = Object.fromEntries(FEATURE_IDS.map((id) => [id, 0])) as Record<FeatureId, number>;
const SIGNALS = { values: silent, safe: silent };

describe('createPaletteGpu', () => {
  it('exposes the palette background and accent in linear RGB', () => {
    const palette = createPaletteGpu(LIGHT);
    palette.update(0);
    expect(palette.background).toEqual([1, 1, 1]);
    expect(palette.accent).toEqual([0, 0, 1]);
  });

  it('crossfades the colours over fadeS seconds of dt, then settles on the new palette', () => {
    const palette = createPaletteGpu(DARK);
    palette.update(0);
    palette.setPalette(LIGHT, 1);
    palette.update(0.5);
    // Eased: halfway in time is halfway in colour (smoothstep(0.5) = 0.5).
    expect(palette.background[0]).toBeCloseTo(0.5, 5);
    palette.update(0.6);
    expect(palette.background).toEqual([1, 1, 1]);
    expect(palette.accent).toEqual([0, 0, 1]);
  });

  it('cuts at once when fadeS is 0', () => {
    const palette = createPaletteGpu(DARK);
    palette.setPalette(LIGHT, 0);
    palette.update(0);
    expect(palette.background).toEqual([1, 1, 1]);
  });

  it('owns the living-colour params (rates integrate with the motion dt)', () => {
    const palette = createPaletteGpu(DARK);
    palette.params.setState(defaultState(PALETTE_SCHEMA));
    palette.params.evaluate(SIGNALS, 60, 1, { reactivity: 1, reducedMotion: false });
    // drift 0.3 cycles/min over 60 s.
    expect(palette.params.get('drift')).toBeCloseTo(0.3 * 60, 5);
    palette.params.reset();
    expect(palette.params.get('drift')).toBe(0);
  });

  it('decodes sRGB hex the same way as the colour module', () => {
    const palette = createPaletteGpu({ ...DARK, background: '#808080' });
    palette.update(0);
    expect(palette.background[1]).toBeCloseTo(srgbToLinear(128 / 255), 6);
  });
});
