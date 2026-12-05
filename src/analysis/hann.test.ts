import { describe, expect, it } from 'vitest';
import { hann } from './hann.ts';

describe('hann', () => {
  it('is periodic: zero at 0, one at size/2, symmetric around it', () => {
    const w = hann(16);
    expect(w).toHaveLength(16);
    expect(w[0]).toBe(0);
    expect(w[8]).toBeCloseTo(1, 12);
    for (let n = 1; n < 8; n++) expect(w[n]).toBeCloseTo(w[16 - n] as number, 12);
  });

  it('sums to size/2 (the gain the STFT normalises by)', () => {
    const sum = hann(2048).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1024, 9);
  });
});
