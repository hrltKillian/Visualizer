import { describe, expect, it } from 'vitest';
import type { Vec3 } from './oklab.ts';
import {
  hexToOklab,
  hexToRgb,
  isHexColor,
  linearToOklab,
  linearToSrgb,
  oklabToLinear,
  oklabToLinearInGamut,
  oklabToOklch,
  oklchToOklab,
  rgbToHex,
  srgbToLinear,
  toByte,
} from './oklab.ts';
import { PALETTES } from './palettes.ts';

function expectClose(actual: Readonly<Vec3>, expected: Readonly<Vec3>, digits: number): void {
  actual.forEach((v, i) => {
    expect(v).toBeCloseTo(expected[i] as number, digits);
  });
}

const SAMPLES: readonly Vec3[] = [
  [0, 0, 0],
  [1, 1, 1],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0.2, 0.5, 0.9],
  [0.75, 0.1, 0.4],
];

describe('hex', () => {
  it('validates #rrggbb only', () => {
    expect(isHexColor('#a1B2c3')).toBe(true);
    for (const bad of ['#abc', 'a1b2c3', '#a1b2c', '#a1b2c3d', '#a1b2cg', '', 42, null]) {
      expect(isHexColor(bad)).toBe(false);
    }
  });

  it('parses channels to 0..1 and throws on invalid input', () => {
    expect(hexToRgb('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(() => hexToRgb('#fff')).toThrow(/Invalid hex/);
  });

  it('round-trips every palette colour', () => {
    const colours = PALETTES.flatMap((p) => [...p.stops, p.background, p.accent]);
    for (const hex of [...colours, '#000000', '#FFFFFF', '#0a7f3c']) {
      expect(rgbToHex(hexToRgb(hex))).toBe(hex.toLowerCase());
    }
  });

  it('clamps out-of-range channels when encoding', () => {
    expect(rgbToHex([-0.5, 0.5, 2])).toBe('#0080ff');
    expect(toByte(1.2)).toBe(255);
    expect(toByte(-1)).toBe(0);
  });
});

describe('sRGB transfer', () => {
  it('matches reference values and round-trips', () => {
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214041, 6);
    expect(srgbToLinear(0.02)).toBeCloseTo(0.02 / 12.92, 9);
    for (let c = 0; c <= 1; c += 0.05) expect(linearToSrgb(srgbToLinear(c))).toBeCloseTo(c, 9);
  });
});

describe('OKLab', () => {
  it('matches reference values', () => {
    expectClose(linearToOklab([1, 1, 1]), [1, 0, 0], 4);
    expectClose(linearToOklab([0, 0, 0]), [0, 0, 0], 9);
    expectClose(hexToOklab('#ff0000'), [0.628, 0.225, 0.126], 3);
  });

  it('round-trips through linear RGB, also in place', () => {
    for (const rgb of SAMPLES) {
      // The published matrices have 10 digits: their round trip is exact to ~1e-7.
      expectClose(oklabToLinear(linearToOklab(rgb)), rgb, 6);
      const v: Vec3 = [...rgb];
      expectClose(oklabToLinear(linearToOklab(v, v), v), rgb, 6);
    }
  });

  it('converts to OKLCh with the hue in degrees and back', () => {
    const lch = oklabToOklch(hexToOklab('#ff0000'));
    expect(lch[1]).toBeCloseTo(0.2577, 3);
    expect(lch[2]).toBeCloseTo(29.23, 1);
    expect(oklabToOklch([0.5, 0, -0.1])[2]).toBeCloseTo(270, 9);
    for (const rgb of SAMPLES) {
      const lab = linearToOklab(rgb);
      expectClose(oklchToOklab(oklabToOklch(lab)), lab, 9);
    }
  });
});

describe('gamut mapping', () => {
  it('leaves in-gamut colours untouched', () => {
    for (const rgb of SAMPLES) expectClose(oklabToLinearInGamut(linearToOklab(rgb)), rgb, 6);
  });

  it('reduces chroma only: in gamut, same L and hue', () => {
    for (let h = 0; h < 360; h += 30) {
      for (const L of [0.15, 0.5, 0.85]) {
        const lab = oklchToOklab([L, 0.4, h]);
        const rgb = oklabToLinearInGamut(lab);
        for (const c of rgb) {
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThanOrEqual(1);
        }
        // The final clamp of a channel within 1e-6 of an edge nudges very dark colours a little
        // (cbrt is steep near 0), still far below one 8-bit step (~0.004 in L).
        const mapped = oklabToOklch(linearToOklab(rgb));
        expect(mapped[0]).toBeCloseTo(L, 4);
        expect(mapped[1]).toBeLessThan(0.4);
        expect(Math.abs(((mapped[2] - h + 540) % 360) - 180)).toBeLessThan(0.05);
      }
    }
  });

  it('clamps L outside 0..1 to white or black', () => {
    expectClose(oklabToLinearInGamut([1.2, 0.1, 0]), [1, 1, 1], 9);
    expectClose(oklabToLinearInGamut([-0.1, 0, 0.1]), [0, 0, 0], 9);
  });
});
