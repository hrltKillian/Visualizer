import { describe, expect, it } from 'vitest';
import { stepEnvelope } from './envelope.ts';

/** One-pole follower towards a constant target, in closed form. */
function closedForm(y0: number, x: number, t: number, tau: number): number {
  return x + (y0 - x) * Math.exp(-t / tau);
}

function follow(y0: number, x: number, dt: number, steps: number, attack: number, release: number) {
  let y = y0;
  for (let i = 0; i < steps; i++) y = stepEnvelope(y, x, dt, attack, release);
  return y;
}

describe('stepEnvelope', () => {
  it('matches the closed form over many small steps, with the attack time while rising', () => {
    expect(follow(0, 1, 1 / 240, 240, 0.1, 0.5)).toBeCloseTo(closedForm(0, 1, 1, 0.1), 12);
    expect(follow(0.2, 0.9, 0.001, 50, 0.03, 0.5)).toBeCloseTo(
      closedForm(0.2, 0.9, 0.05, 0.03),
      12,
    );
  });

  it('uses the release time while falling', () => {
    expect(follow(1, 0.2, 1 / 60, 30, 0.01, 0.4)).toBeCloseTo(closedForm(1, 0.2, 0.5, 0.4), 12);
  });

  it('does not depend on the frame rate', () => {
    const at30 = follow(0, 1, 1 / 30, 15, 0.12, 0.25);
    const at144 = follow(0, 1, 1 / 144, 72, 0.12, 0.25);
    expect(at30).toBeCloseTo(at144, 12);
  });

  it('jumps to the target when τ <= 0 and holds when dt = 0', () => {
    expect(stepEnvelope(0.3, 0.8, 1 / 60, 0, 1)).toBe(0.8);
    expect(stepEnvelope(0.8, 0.3, 1 / 60, 1, -1)).toBe(0.3);
    expect(stepEnvelope(0.3, 0.8, 0, 0.1, 0.1)).toBe(0.3);
  });

  it('never overshoots the target', () => {
    expect(stepEnvelope(0, 1, 10, 0.01, 0.01)).toBeLessThanOrEqual(1);
    expect(stepEnvelope(1, 0, 10, 0.01, 0.01)).toBeGreaterThanOrEqual(0);
  });
});
