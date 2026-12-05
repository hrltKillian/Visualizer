import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng.ts';
import { MIN_ONSET_STRENGTH, onsetEnvelope, pickOnsets, transientFlux } from './onsets.ts';
import { DEFAULT_ONSET_THRESHOLDS, HIT_IDS } from './types.ts';

const HOP = 0.01;
const FRAMES = 3000;

/** Flux with a unit impulse at each of `frames` on top of `base`. */
function impulses(
  frames: readonly number[],
  base: Float32Array = new Float32Array(FRAMES),
): Float32Array {
  const flux = Float32Array.from(base);
  for (const f of frames) flux[f] = (flux[f] as number) + 1;
  return flux;
}

/** Stationary flux: 1 ± uniform noise with coefficient of variation `cv`. */
function stationary(seed: number, cv: number, length = FRAMES): Float32Array {
  const rng = createRng(seed);
  return Float32Array.from({ length }, () => 1 + cv * Math.sqrt(12) * (rng.next() - 0.5));
}

const fullBass = new Float32Array(FRAMES).fill(1);
const clickFrames = Array.from({ length: 50 }, (_, k) => 50 + Math.round(k * 46.875));

describe('onsetEnvelope', () => {
  it('stays zero (never NaN) on silent or constant flux', () => {
    expect(onsetEnvelope(new Float32Array(FRAMES), HOP).every((v) => v === 0)).toBe(true);
    expect(onsetEnvelope(new Float32Array(FRAMES).fill(4), HOP).every((v) => v === 0)).toBe(true);
    expect(onsetEnvelope(new Float32Array(0), HOP)).toHaveLength(0);
  });

  it('reads sparse clicks near 1 and the transient part is never negative', () => {
    const flux = impulses(clickFrames, new Float32Array(FRAMES).fill(0.05));
    const envelope = onsetEnvelope(flux, HOP);
    for (const f of clickFrames) expect(envelope[f]).toBeGreaterThan(0.9);
    expect(transientFlux(flux, HOP).every((v) => v >= 0)).toBe(true);
  });

  it('keeps a near-empty band weak: the scale never drops below FLUX_FLOOR', () => {
    // Leakage wobble of a clean pad in the kick band: ≈ 0.01 nats per bin.
    const flux = stationary(4, 0.5).map((v) => v * 0.01);
    expect(Math.max(...onsetEnvelope(flux, HOP))).toBeLessThan(0.1);
  });

  it('is scale-free above FLUX_FLOOR', () => {
    const flux = impulses(clickFrames, stationary(1, 0.05));
    const scaled = flux.map((v) => v * 1000);
    const a = onsetEnvelope(flux, HOP);
    const b = onsetEnvelope(scaled, HOP);
    for (let i = 0; i < FRAMES; i += 97) expect(b[i]).toBeCloseTo(a[i] as number, 4);
  });
});

describe('pickOnsets', () => {
  it('finds every click of a train within ±1 frame, sorted, strengths in [0.05, 1]', () => {
    for (const id of HIT_IDS) {
      const flux = impulses(clickFrames, stationary(2, 0.05));
      const { times, strengths } = pickOnsets(onsetEnvelope(flux, HOP), HOP, id, fullBass);
      // The noise bed may add a few weak candidates; only the clicks reach the default threshold.
      const accepted = times.filter(
        (_, k) => (strengths[k] as number) >= DEFAULT_ONSET_THRESHOLDS[id],
      );
      expect(accepted).toHaveLength(clickFrames.length);
      clickFrames.forEach((f, k) => {
        expect(Math.abs((accepted[k] as number) - f * HOP)).toBeLessThanOrEqual(HOP + 1e-9);
      });
      for (let k = 1; k < times.length; k++) {
        expect(times[k] as number).toBeGreaterThan(times[k - 1] as number);
      }
      for (const s of strengths) {
        expect(s).toBeGreaterThanOrEqual(MIN_ONSET_STRENGTH);
        expect(s).toBeLessThanOrEqual(1);
      }
    }
  });

  it('respects the wait after a kept peak (kick 120 ms, hat 60 ms)', () => {
    // Pairs 50 ms apart, then 70 ms apart, the second click of each pair weaker.
    const flux = new Float32Array(FRAMES);
    for (const [start, gap] of [
      [500, 5],
      [1500, 7],
    ] as const) {
      flux[start] = 1;
      flux[start + gap] = 0.8;
    }
    const kicks = pickOnsets(onsetEnvelope(flux, HOP), HOP, 'kick', fullBass);
    expect(Array.from(kicks.times, (t) => Math.round(t / HOP))).toEqual([500, 1500]);
    const hats = pickOnsets(onsetEnvelope(flux, HOP), HOP, 'hat', fullBass);
    expect(Array.from(hats.times, (t) => Math.round(t / HOP))).toEqual([500, 1500, 1507]);
  });

  it('gates kicks on the normalised bass curve', () => {
    const envelope = onsetEnvelope(impulses(clickFrames), HOP);
    const bass = new Float32Array(FRAMES).fill(0.2);
    expect(pickOnsets(envelope, HOP, 'kick', bass).times).toHaveLength(0);
    expect(pickOnsets(envelope, HOP, 'snare', bass).times).toHaveLength(clickFrames.length);
    bass[clickFrames[3] as number] = 0.3;
    // The low end of a kick shows up to 30 ms after its novelty peak.
    bass[(clickFrames[5] as number) + 3] = 0.3;
    expect(Array.from(pickOnsets(envelope, HOP, 'kick', bass).times)).toEqual([
      (clickFrames[3] as number) * HOP,
      (clickFrames[5] as number) * HOP,
    ]);
  });

  it('keeps stationary noise to a few weak candidates, none at the default thresholds', () => {
    // 5 % variation: what runStft gives for white noise on the global and hat flux.
    const durationS = 60;
    const flux = stationary(3, 0.05, durationS / HOP);
    const bass = new Float32Array(flux.length).fill(1);
    for (const id of HIT_IDS) {
      const { strengths } = pickOnsets(onsetEnvelope(flux, HOP), HOP, id, bass);
      expect(strengths.length).toBeLessThan(durationS);
      expect(strengths.filter((s) => s >= DEFAULT_ONSET_THRESHOLDS[id])).toHaveLength(0);
    }
  });

  it('finds nothing in silence', () => {
    const silence = new Float32Array(FRAMES);
    for (const id of HIT_IDS) {
      const list = pickOnsets(onsetEnvelope(silence, HOP), HOP, id, fullBass);
      expect(list.times).toHaveLength(0);
      expect(list.strengths).toHaveLength(0);
    }
  });
});
