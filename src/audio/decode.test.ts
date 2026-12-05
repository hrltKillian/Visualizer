import { describe, expect, it } from 'vitest';
import { mixdown } from './decode.ts';

describe('mixdown', () => {
  it('averages every channel sample by sample', () => {
    const left = Float32Array.from([1, 0.5, -1, 0]);
    const right = Float32Array.from([0, 0.5, 1, -0.5]);
    expect(Array.from(mixdown([left, right]))).toEqual([0.5, 0.5, 0, -0.25]);
  });

  it('averages more than two channels', () => {
    const mono = mixdown([Float32Array.of(0.3), Float32Array.of(0.6), Float32Array.of(0.9)]);
    expect(mono[0]).toBeCloseTo(0.6, 6);
  });

  it('copies a single channel instead of aliasing it (the mono is transferred to the worker)', () => {
    const channel = Float32Array.from([0.1, -0.2]);
    const mono = mixdown([channel]);
    expect(Array.from(mono)).toEqual(Array.from(channel));
    expect(mono.buffer).not.toBe(channel.buffer);
  });

  it('returns an empty signal without channels', () => {
    expect(mixdown([])).toHaveLength(0);
  });
});
