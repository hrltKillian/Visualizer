// Scalar helpers shared by every pure module. Allocation-free, GLSL-like semantics.

export function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse of `lerp`: where `v` sits between `a` and `b`. An empty range yields 0 instead of NaN. */
export function invLerp(a: number, b: number, v: number): number {
  return a === b ? 0 : (v - a) / (b - a);
}

/** Hermite step between two edges. Equal edges degrade to a hard step (the limit), not NaN. */
export function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp01(invLerp(e0, e1, x));
  return t * t * (3 - 2 * t);
}

/** Fractional part, always in [0, 1) (also for negative inputs). */
export function fract(x: number): number {
  return mod(x, 1);
}

/** Modulo with the sign of `n` (`n > 0` gives [0, n)), unlike JS `%` which keeps the sign of `a`. */
export function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/**
 * Index of the last element `<= x` in an ascending array, or -1 when every element is greater
 * (or the array is empty). Binary search: timelines hold thousands of onsets.
 */
export function lastIndexAtOrBefore(sorted: ArrayLike<number>, x: number): number {
  // Invariant: sorted[i] <= x for every i < lo, sorted[i] > x for every i >= hi.
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sorted[mid] as number) <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
