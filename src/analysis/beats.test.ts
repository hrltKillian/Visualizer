import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng.ts';
import { beatEnvelope, beatGrid, estimateTempo, trackBeats } from './beats.ts';
import type { OnsetList } from './types.ts';

const HOP = 0.01;
const DURATION_S = 30;
const FRAMES = DURATION_S / HOP;
const NO_KICKS: OnsetList = { times: new Float64Array(0), strengths: new Float32Array(0) };
const FLAT_BASS = new Float32Array(FRAMES);

/** Click times at a constant tempo from 1 s to 1 s before the end. */
function steadyClicks(bpm: number): number[] {
  const clicks: number[] = [];
  for (let t = 1; t < DURATION_S - 1; t += 60 / bpm) clicks.push(t);
  return clicks;
}

/** Envelope with a unit impulse at the frame nearest to each click. */
function clickEnvelope(clicks: readonly number[]): Float32Array {
  const envelope = new Float32Array(FRAMES);
  for (const t of clicks) envelope[Math.round(t / HOP)] = 1;
  return envelope;
}

/** Largest distance from a beat to its nearest click (seconds). */
function worstError(beats: Float64Array, clicks: readonly number[]): number {
  let worst = 0;
  for (const b of beats) worst = Math.max(worst, Math.min(...clicks.map((c) => Math.abs(c - b))));
  return worst;
}

describe('beatEnvelope', () => {
  it('sums the clamped band envelopes', () => {
    const envelope = beatEnvelope([
      Float32Array.of(0.5, 3),
      Float32Array.of(0, 0.25),
      Float32Array.of(0.1, 0),
      Float32Array.of(0.2, 2),
    ]);
    expect(envelope[0]).toBeCloseTo(0.8, 6);
    expect(envelope[1]).toBeCloseTo(2.25, 6);
  });
});

describe('estimateTempo', () => {
  it('lets every band vote once: a 3-against-2 figure in one band cannot outvote the pulse', () => {
    // Kick, hat and flux pulse at 136 BPM; the snare band carries a loud dotted-quarter figure
    // (every 1.5 beats, i.e. 91 BPM), as a trance lead does. The plain sum read 91.
    const beat = 60 / 136;
    const pulse = clickEnvelope(steadyClicks(136));
    const figure = new Float32Array(FRAMES);
    for (let t = 1; t < DURATION_S - 1; t += 1.5 * beat) {
      for (let k = 0; k < 6; k++) figure[Math.round(t / HOP) + k] = 3;
    }
    const tempo = estimateTempo([pulse, figure, pulse, pulse], HOP);
    expect(Math.abs(tempo - 136)).toBeLessThan(1);
  });

  it('reads 0 when no band has periodicity', () => {
    expect(estimateTempo([new Float32Array(FRAMES), new Float32Array(FRAMES)], HOP)).toBe(0);
  });
});

describe('beatGrid', () => {
  it('tracks a 128 BPM click train: every beat within ±10 ms, bpm within ±0.5', () => {
    const clicks = steadyClicks(128);
    const grid = beatGrid([clickEnvelope(clicks)], HOP, NO_KICKS, FLAT_BASS);
    expect(grid.times).toHaveLength(clicks.length);
    expect(worstError(grid.times, clicks)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(grid.bpm - 128)).toBeLessThanOrEqual(0.5);
    expect(grid.confidence).toBeGreaterThan(0.8);
  });

  it('follows a tempo ramp from 118 to 124 BPM within ±20 ms', () => {
    const clicks: number[] = [];
    for (let t = 1; t < DURATION_S - 1; t += 60 / (118 + (6 * t) / DURATION_S)) clicks.push(t);
    const grid = beatGrid([clickEnvelope(clicks)], HOP, NO_KICKS, FLAT_BASS);
    expect(grid.times).toHaveLength(clicks.length);
    expect(worstError(grid.times, clicks)).toBeLessThanOrEqual(0.02);
    expect(grid.bpm).toBeGreaterThan(118);
    expect(grid.bpm).toBeLessThan(124);
  });

  it('keeps 90 and 160 BPM trains at their own tempo (the prior favours them over 45 / 80)', () => {
    for (const bpm of [90, 160]) {
      const clicks = steadyClicks(bpm);
      const envelope = clickEnvelope(clicks);
      expect(Math.abs(estimateTempo([envelope], HOP) - bpm)).toBeLessThan(1);
      const grid = beatGrid([envelope], HOP, NO_KICKS, FLAT_BASS);
      expect(Math.abs(grid.bpm - bpm)).toBeLessThanOrEqual(0.5);
      expect(worstError(grid.times, clicks)).toBeLessThanOrEqual(0.01);
    }
  });

  it('gives a noise-only envelope a low confidence', () => {
    const rng = createRng(11);
    for (const sparse of [false, true]) {
      // Dense noise, and noise that is zero half the time like a rectified onset envelope.
      const noise = Float32Array.from({ length: FRAMES }, () => {
        const v = rng.next();
        return sparse ? Math.max(0, 4 * v - 2) : 4 * v;
      });
      expect(beatGrid([noise], HOP, NO_KICKS, FLAT_BASS).confidence).toBeLessThan(0.2);
    }
  });

  it('scales the confidence by the on-beat strength (a faint regular wobble is no pulse)', () => {
    const clicks = steadyClicks(128);
    const faint = clickEnvelope(clicks).map((v) => v * 0.1);
    expect(beatGrid([faint], HOP, NO_KICKS, FLAT_BASS).confidence).toBeLessThan(0.15);
  });

  it('returns an empty grid on silence or too few onsets, never NaN', () => {
    const empty = { bpm: 0, confidence: 0, downbeat: 0 };
    const silence = beatGrid([new Float32Array(FRAMES)], HOP, NO_KICKS, FLAT_BASS);
    expect(silence).toMatchObject(empty);
    expect(silence.times).toHaveLength(0);
    const twoClicks = beatGrid([clickEnvelope([5, 5.5])], HOP, NO_KICKS, FLAT_BASS);
    expect(twoClicks).toMatchObject(empty);
    expect(beatGrid([new Float32Array(0)], HOP, NO_KICKS, new Float32Array(0))).toMatchObject(
      empty,
    );
  });

  it('puts the downbeat on the beats with the strongest kicks or bass rises', () => {
    const clicks = steadyClicks(120);
    const envelope = clickEnvelope(clicks);
    // Strong kicks on beats 2, 6, 10... (j ≡ 2 mod 4), weak elsewhere.
    const kick: OnsetList = {
      times: Float64Array.from(clicks),
      strengths: Float32Array.from(clicks, (_, j) => (j % 4 === 2 ? 1 : 0.3)),
    };
    expect(beatGrid([envelope], HOP, kick, FLAT_BASS).downbeat).toBe(2);
    // No kicks: a bass step up at every beat j ≡ 3 (mod 4).
    const bass = new Float32Array(FRAMES);
    clicks.forEach((t, j) => {
      if (j % 4 === 3) bass.fill(1, Math.round(t / HOP), Math.round(t / HOP) + 30);
    });
    expect(beatGrid([envelope], HOP, NO_KICKS, bass).downbeat).toBe(3);
  });
});

describe('trackBeats', () => {
  it('returns increasing frames on the clicks', () => {
    const clicks = steadyClicks(100);
    const frames = trackBeats(clickEnvelope(clicks), HOP, 100);
    expect(Array.from(frames)).toEqual(clicks.map((t) => Math.round(t / HOP)));
  });
});
