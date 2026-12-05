import { describe, expect, it } from 'vitest';
import { BAND_COUNT, type FeatureTimeline } from '../analysis/types.ts';
import { createDemoTrack } from './demoTimeline.ts';
import { curveAt, pulseAt, spectrumAt } from './sampling.ts';

describe('curveAt', () => {
  const curve = Float32Array.of(0, 1, 4);
  const hop = 0.5;

  it('interpolates linearly between frames (frame i sits at i·hop)', () => {
    expect(curveAt(curve, hop, 0)).toBe(0);
    expect(curveAt(curve, hop, 0.25)).toBeCloseTo(0.5, 12);
    expect(curveAt(curve, hop, 0.5)).toBe(1);
    expect(curveAt(curve, hop, 0.75)).toBeCloseTo(2.5, 12);
  });

  it('holds the end values outside the curve', () => {
    expect(curveAt(curve, hop, -3)).toBe(0);
    expect(curveAt(curve, hop, 1)).toBe(4);
    expect(curveAt(curve, hop, 99)).toBe(4);
  });

  it('reads 0 from an empty curve and the value of a single frame', () => {
    expect(curveAt(new Float32Array(0), hop, 1)).toBe(0);
    expect(curveAt(Float32Array.of(0.7), hop, 1)).toBeCloseTo(0.7, 6);
  });
});

describe('spectrumAt', () => {
  const base = createDemoTrack(1).timeline;
  // Frame 0 rises across the bands, frame 1 falls.
  const spectrum = new Float32Array(2 * BAND_COUNT);
  for (let b = 0; b < BAND_COUNT; b++) {
    spectrum[b] = b / BAND_COUNT;
    spectrum[BAND_COUNT + b] = 1 - b / BAND_COUNT;
  }
  const timeline: FeatureTimeline = { ...base, frames: 2, spectrum };
  const out = new Float32Array(BAND_COUNT);

  it('interpolates every band between two frames', () => {
    spectrumAt(timeline, timeline.hop / 4, out);
    for (let b = 0; b < BAND_COUNT; b++) {
      const x = b / BAND_COUNT;
      expect(out[b]).toBeCloseTo(0.75 * x + 0.25 * (1 - x), 6);
    }
  });

  it('holds the last frame past the end and fills zeros without frames', () => {
    spectrumAt(timeline, 10, out);
    expect(out[0]).toBeCloseTo(1, 6);
    spectrumAt({ ...timeline, frames: 0, spectrum: new Float32Array(0) }, 1, out);
    expect(Array.from(out).every((v) => v === 0)).toBe(true);
  });
});

describe('pulseAt', () => {
  const list = { times: Float64Array.of(1, 2), strengths: Float32Array.of(0.5, 1) };

  it('decays the last event exponentially and reads 0 before the first one', () => {
    expect(pulseAt(list, 0.5, 0.1)).toBe(0);
    expect(pulseAt(list, 1, 0.1)).toBe(0.5);
    expect(pulseAt(list, 1.1, 0.1)).toBeCloseTo(0.5 * Math.exp(-1), 12);
    expect(pulseAt(list, 2.2, 0.1)).toBeCloseTo(Math.exp(-2), 12);
  });

  it('reads 0 from an empty list', () => {
    expect(pulseAt({ times: new Float64Array(0), strengths: new Float32Array(0) }, 3, 0.1)).toBe(0);
  });
});
