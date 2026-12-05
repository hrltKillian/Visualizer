import { describe, expect, it } from 'vitest';
import { createRng, hashSeed } from './rng.ts';

const DRAWS = 10_000;

describe('createRng', () => {
  it('matches the reference mulberry32 sequence', () => {
    expect(createRng(1).next()).toBe(0.6270739405881613);
  });

  it('replays the same sequence for the same seed', () => {
    const a = createRng(1234);
    const b = createRng(1234);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('gives different sequences for different seeds', () => {
    const a = createRng(1);
    const b = createRng(2);
    const equalDraws = Array.from({ length: 100 }, () => a.next() === b.next()).filter(Boolean);
    expect(equalDraws).toHaveLength(0);
  });

  it('keeps next() in [0, 1) with a roughly uniform mean', () => {
    const rng = createRng(hashSeed('range'));
    let sum = 0;
    for (let i = 0; i < DRAWS; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / DRAWS).toBeCloseTo(0.5, 1);
  });

  it('keeps int(n) in [0, n) and hits every value', () => {
    const rng = createRng(7);
    const seen = new Set<number>();
    for (let i = 0; i < DRAWS; i++) {
      const v = rng.int(6);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(6);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
  });
});

describe('hashSeed', () => {
  it('is stable across runs (pinned values)', () => {
    expect(hashSeed()).toBe(2872998923);
    expect(hashSeed('viz')).toBe(4156488629);
    expect(hashSeed('layer', 3)).toBe(3746794033);
    expect(hashSeed(42)).toBe(686566589);
  });

  it('is order-sensitive and separates parts', () => {
    expect(hashSeed(3, 'layer')).toBe(514684798);
    expect(hashSeed('a', 'b')).not.toBe(hashSeed('b', 'a'));
    expect(hashSeed('ab', 'c')).not.toBe(hashSeed('a', 'bc'));
  });

  it('returns a uint32', () => {
    for (const parts of [['x'], [1, 2, 3], ['ünïcödé', -1.5]]) {
      const h = hashSeed(...parts);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(2 ** 32);
    }
  });
});
