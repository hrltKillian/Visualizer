import { describe, expect, it } from 'vitest';
import { AUDIBLE_LEVEL_DB, DB_FLOOR } from './bands.ts';
import {
  brightness,
  mapAudiblePercentiles,
  normalizeSpectrum,
  percentile,
  smoothSymmetric,
} from './normalize.ts';
import { BAND_COUNT } from './types.ts';

describe('percentile', () => {
  it('interpolates linearly between ranks and clamps p', () => {
    const v = [4, 1, 3, 2];
    expect(percentile(v, 0)).toBe(1);
    expect(percentile(v, 100)).toBe(4);
    expect(percentile(v, 50)).toBe(2.5);
    expect(percentile(v, 25)).toBeCloseTo(1.75, 12);
    expect(percentile(v, -5)).toBe(1);
    expect(percentile(v, 150)).toBe(4);
  });

  it('handles empty and single-value input', () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([7], 98)).toBe(7);
  });

  it('does not mutate its input', () => {
    const v = new Float32Array([3, 1, 2]);
    percentile(v, 50);
    expect([...v]).toEqual([3, 1, 2]);
  });
});

describe('mapAudiblePercentiles', () => {
  const loud = (n: number): Float32Array => new Float32Array(n).fill(-20);

  it('maps the low percentile → 0 and the high one → 1, clamped, into a new array', () => {
    const v = Float32Array.from({ length: 101 }, (_, i) => i);
    const out = mapAudiblePercentiles(v, loud(101), { low: 10, high: 90 });
    expect(out).not.toBe(v);
    expect(out[10]).toBe(0);
    expect(out[50]).toBeCloseTo(0.5, 6);
    expect(out[90]).toBe(1);
    expect(out[0]).toBe(0);
    expect(out[100]).toBe(1);
    expect(v[50]).toBe(50);
  });

  it('takes the range from the audible frames only: silence does not squeeze the rest', () => {
    // 60 % silent frames (floored values), then the music rising 0 → 99.
    const values = Float32Array.from({ length: 250 }, (_, i) => (i < 150 ? DB_FLOOR : i - 150));
    const level = Float32Array.from(values, (_, i) => (i < 150 ? DB_FLOOR : AUDIBLE_LEVEL_DB));
    const out = mapAudiblePercentiles(values, level, { low: 0, high: 100 });
    expect(out.subarray(0, 150).every((v) => v === 0)).toBe(true);
    expect(out[200]).toBeCloseTo(50 / 99, 6);
    expect(out[249]).toBe(1);
  });

  it('reads 0 everywhere when nothing is audible or the input is constant, never NaN', () => {
    const silent = Float32Array.of(-80, -90, DB_FLOOR);
    expect([...mapAudiblePercentiles([1, 2, 3], silent, { low: 5, high: 98 })]).toEqual([0, 0, 0]);
    expect([...mapAudiblePercentiles([5, 5, 5], loud(3), { low: 5, high: 98 })]).toEqual([0, 0, 0]);
  });

  it('never maps below `floor` or across less than `minSpan`', () => {
    // A noise floor wobbling around −92 dB: under the floor it reads 0, not full-scale flicker.
    const noise = Float32Array.of(-96, -88, -92, -90, -94);
    const range = { low: 0, high: 100, floor: -68 };
    expect([...mapAudiblePercentiles(noise, loud(5), range)]).toEqual([0, 0, 0, 0, 0]);
    // A steady value wobbling by 0.1 stays near 0 instead of spanning 0..1.
    const steady = Float32Array.of(-20, -19.9, -20, -19.9);
    const out = mapAudiblePercentiles(steady, loud(4), { low: 0, high: 100, minSpan: 10 });
    expect(Math.max(...out)).toBeCloseTo(0.01, 5);
  });
});

describe('smoothSymmetric', () => {
  it('averages a centred window and shrinks it at the edges', () => {
    const out = smoothSymmetric([0, 0, 3, 0, 0], 1);
    expect([...out]).toEqual([0, 1, 1, 1, 0]);
    expect([...smoothSymmetric([2, 4], 5)]).toEqual([3, 3]);
  });

  it('keeps constants constant and radius 0 is the identity', () => {
    expect([...smoothSymmetric([2, 2, 2, 2], 3)]).toEqual([2, 2, 2, 2]);
    expect([...smoothSymmetric([1, 5, 2], 0)]).toEqual([1, 5, 2]);
    expect(smoothSymmetric([], 3)).toHaveLength(0);
  });
});

describe('normalizeSpectrum', () => {
  it('maps every band against one shared p98 reference with a 48 dB window', () => {
    const frames = 100;
    // Band b reads −b dB in every frame: the reference is near the loudest band (0 dB).
    const db = Float32Array.from({ length: frames * BAND_COUNT }, (_, i) => -(i % BAND_COUNT));
    const out = normalizeSpectrum(db, frames);
    const ref = percentile(db, 98);
    for (const b of [0, 10, 40, 63]) {
      expect(out[b]).toBeCloseTo(Math.min(1, Math.max(0, (-b - (ref - 48)) / 48)), 5);
    }
    // Balance is preserved: louder bands stay higher, not each band rescaled to 1.
    expect(out[0] as number).toBeGreaterThan(out[20] as number);
    expect(out[63]).toBe(0);
  });

  it('gives a silent (all DB_FLOOR) track 0 everywhere, never NaN', () => {
    const out = normalizeSpectrum(new Float32Array(10 * BAND_COUNT).fill(DB_FLOOR), 10);
    for (const v of out) expect(v).toBe(0);
  });

  it('rejects a size that does not match frames × BAND_COUNT', () => {
    expect(() => normalizeSpectrum(new Float32Array(10), 1)).toThrow();
  });
});

describe('brightness', () => {
  it('maps 200 Hz → 0 and 8 kHz → 1 on a log scale, clamped', () => {
    const level = new Float32Array(5).fill(-20);
    const out = brightness(new Float32Array([200, 8000, Math.sqrt(200 * 8000), 50, 15000]), level);
    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(1, 6);
    expect(out[2]).toBeCloseTo(0.5, 6);
    expect(out[3]).toBe(0);
    expect(out[4]).toBe(1);
  });

  it('holds the previous value while silent; leading silence reads 0', () => {
    const centroid = new Float32Array([0, 8000, 0, 3000, 1000]);
    const level = new Float32Array([-100, -20, -100, -95, -20]);
    const out = brightness(centroid, level);
    expect(out[0]).toBe(0);
    expect(out[2]).toBe(out[1]);
    expect(out[3]).toBe(out[1]);
    expect(out[4] as number).toBeLessThan(out[1] as number);
  });
});
