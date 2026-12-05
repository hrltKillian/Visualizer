// Attack/release follower driven by the clock step, so smoothing is frame-rate independent.

/**
 * One step of a one-pole follower towards `x`: `y + (x − y)·(1 − exp(−dt/τ))`, with τ = `attack`
 * while rising and `release` while falling. Exact for a constant target, whatever the step size,
 * so live (variable dt) and export (fixed dt) converge identically. τ <= 0 means "no smoothing".
 */
export function stepEnvelope(
  y: number,
  x: number,
  dt: number,
  attack: number,
  release: number,
): number {
  const tau = x > y ? attack : release;
  if (tau <= 0) return x;
  return y + (x - y) * (1 - Math.exp(-dt / tau));
}
