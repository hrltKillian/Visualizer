import { describe, expect, it } from 'vitest';
import type { BakeOptions } from './bake.ts';
import { bakeLut } from './bake.ts';
import type { Vec3 } from './oklab.ts';
import { hexToRgb, linearToOklab, oklabToOklch, srgbToLinear } from './oklab.ts';
import { PALETTES } from './palettes.ts';

const SIZE = 256;
const NEON = PALETTES[0]?.stops ?? [];
const ICE = PALETTES[1]?.stops ?? [];

function bake(stops: readonly string[], options?: BakeOptions): Uint8Array {
  const lut = new Uint8Array(SIZE * 4);
  bakeLut(lut, stops, options);
  return lut;
}

function entryOklab(lut: Uint8Array, i: number): Vec3 {
  const rgb: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) rgb[c] = srgbToLinear((lut[i * 4 + c] as number) / 255);
  return linearToOklab(rgb);
}

function expectBytesClose(actual: Uint8Array, expected: Uint8Array, tolerance = 1): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((v, i) => {
    expect(Math.abs(v - (expected[i] as number))).toBeLessThanOrEqual(tolerance);
  });
}

function expectEntry(lut: Uint8Array, i: number, hex: string): void {
  const rgb = hexToRgb(hex).map((c) => Math.round(c * 255));
  expectBytesClose(lut.subarray(i * 4, i * 4 + 4), Uint8Array.from([...rgb, 255]));
}

describe('bakeLut', () => {
  it('starts and ends on the first and last stops, opaque everywhere', () => {
    for (const { stops } of PALETTES) {
      const lut = bake(stops);
      expectEntry(lut, 0, stops[0] as string);
      expectEntry(lut, SIZE - 1, stops[stops.length - 1] as string);
      for (let i = 0; i < SIZE; i++) expect(lut[i * 4 + 3]).toBe(255);
    }
  });

  it('goes dark → bright for every curated palette', () => {
    for (const { stops } of PALETTES) {
      const lut = bake(stops);
      for (let i = 1; i < SIZE; i++) {
        // One 8-bit step of tolerance: quantisation can wobble L on flat stretches.
        expect(entryOklab(lut, i)[0]).toBeGreaterThan(entryOklab(lut, i - 1)[0] - 0.004);
      }
    }
  });

  it('fills any multiple-of-4 target', () => {
    const lut = new Uint8Array(3 * 4);
    bakeLut(lut, ['#000000', '#ffffff']);
    expect([...lut]).toEqual([0, 0, 0, 255, 99, 99, 99, 255, 255, 255, 255, 255]);
  });

  it('treats a full hue turn as identity', () => {
    expectBytesClose(bake(NEON, { hueShiftDeg: 360 }), bake(NEON));
  });

  it('rotates the OKLCh hue by hueShiftDeg', () => {
    const i = 192;
    const before = oklabToOklch(entryOklab(bake(NEON), i))[2];
    const after = oklabToOklch(entryOklab(bake(NEON, { hueShiftDeg: 90 }), i))[2];
    expect(Math.abs(((after - before - 90 + 540) % 360) - 180)).toBeLessThan(3);
  });

  it('gives greys at saturation 0', () => {
    const lut = bake(NEON, { saturation: 0 });
    for (let i = 0; i < SIZE; i++) {
      const o = i * 4;
      expect(Math.abs((lut[o] as number) - (lut[o + 1] as number))).toBeLessThanOrEqual(1);
      expect(Math.abs((lut[o + 1] as number) - (lut[o + 2] as number))).toBeLessThanOrEqual(1);
    }
  });

  it('crossfades from the stops (t = 0) to the target palette (t = 1)', () => {
    expect(bake(NEON, { to: ICE, t: 0 })).toEqual(bake(NEON));
    expectBytesClose(bake(NEON, { to: ICE, t: 1 }), bake(ICE));
    const half = bake(NEON, { to: ICE, t: 0.5 });
    expect(half).not.toEqual(bake(NEON));
    expect(half).not.toEqual(bake(ICE));
  });

  it('rejects an empty palette', () => {
    expect(() => bake([])).toThrow(/at least one stop/);
  });
});
