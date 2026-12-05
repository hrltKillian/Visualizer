// Seeded randomness: visual code must be reproducible frame-for-frame (live vs export).

import type { Rng } from './types.ts';

/** Mulberry32: one 32-bit word of state, fast, good enough for visuals. `seed` is read as uint32. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n) };
}

/** Stable uint32 from any mix of strings and numbers (numbers hash as their string form). */
export function hashSeed(...parts: (string | number)[]): number {
  // A control character as separator so ('ab', 'c') and ('a', 'bc') differ.
  const text = parts.join('\u001f');
  // FNV-1a over UTF-16 code units.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  }
  // Murmur3 finalizer: FNV-1a alone barely mixes the last characters into the high bits.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
