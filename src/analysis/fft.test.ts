import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng.ts';
import { createRealFft } from './fft.ts';

/** O(n²) reference: |X[k]|² for k = 0..n/2. */
function naivePower(x: Float64Array): Float64Array {
  const n = x.length;
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) {
    let re = 0;
    let im = 0;
    for (let t = 0; t < n; t++) {
      const angle = (-2 * Math.PI * k * t) / n;
      re += (x[t] as number) * Math.cos(angle);
      im += (x[t] as number) * Math.sin(angle);
    }
    out[k] = re * re + im * im;
  }
  return out;
}

/** Largest absolute difference relative to the largest reference value. */
function relativeError(actual: Float64Array, expected: Float64Array): number {
  let maxDiff = 0;
  let maxRef = 0;
  for (let k = 0; k < expected.length; k++) {
    maxDiff = Math.max(maxDiff, Math.abs((actual[k] as number) - (expected[k] as number)));
    maxRef = Math.max(maxRef, Math.abs(expected[k] as number));
  }
  return maxDiff / maxRef;
}

function fftPower(x: Float64Array): Float64Array {
  const out = new Float64Array(x.length / 2 + 1);
  createRealFft(x.length).power(x, out);
  return out;
}

describe('createRealFft', () => {
  it('matches a naive DFT on random input at several sizes', () => {
    const rng = createRng(7);
    for (const size of [4, 8, 64, 512, 2048]) {
      const x = Float64Array.from({ length: size }, () => rng.next() * 2 - 1);
      expect(relativeError(fftPower(x), naivePower(x))).toBeLessThan(1e-4);
    }
  });

  it('matches a naive DFT on a sinusoid and puts its energy in the right bin', () => {
    const size = 256;
    const x = Float64Array.from({ length: size }, (_, t) =>
      Math.sin((2 * Math.PI * 10 * t) / size),
    );
    const power = fftPower(x);
    expect(relativeError(power, naivePower(x))).toBeLessThan(1e-4);
    // A unit sine on an exact bin: |X[10]| = size/2.
    expect(power[10]).toBeCloseTo((size / 2) ** 2, 6);
    expect(power[11]).toBeLessThan(1e-12 * (size / 2) ** 2);
  });

  it('handles DC and Nyquist bins', () => {
    const size = 32;
    const x = Float64Array.from({ length: size }, (_, t) => 1 + (t % 2 === 0 ? 0.5 : -0.5));
    const power = fftPower(x);
    expect(power[0]).toBeCloseTo(size ** 2, 9);
    expect(power[size / 2]).toBeCloseTo((size / 2) ** 2, 9);
  });

  it('is repeatable (no state leaks between calls) and does not modify its input', () => {
    const rng = createRng(3);
    const x = Float64Array.from({ length: 128 }, () => rng.next());
    const copy = x.slice();
    const fft = createRealFft(128);
    const a = new Float64Array(65);
    const b = new Float64Array(65);
    fft.power(x, a);
    fft.power(x, b);
    expect(b).toEqual(a);
    expect(x).toEqual(copy);
  });

  it('rejects sizes that are not powers of two', () => {
    expect(() => createRealFft(1000)).toThrow();
    expect(() => createRealFft(2)).toThrow();
  });
});
