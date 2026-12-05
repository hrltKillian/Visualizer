import { describe, expect, it } from 'vitest';
import { WAVE_SIZE } from '../analysis/types.ts';
import { triggeredWindow } from './waveform.ts';

const RATE = 32000;
const FREQUENCY = 440;
const SINE = Float32Array.from({ length: RATE }, (_, n) =>
  Math.sin((2 * Math.PI * FREQUENCY * n) / RATE),
);
/** Largest change between two consecutive samples of the sine. */
const SAMPLE_STEP = (2 * Math.PI * FREQUENCY) / RATE;

describe('triggeredWindow', () => {
  it('starts every window on a rising zero crossing, so the wave stands still', () => {
    const reference = new Float32Array(WAVE_SIZE);
    const out = new Float32Array(WAVE_SIZE);
    triggeredWindow(SINE, RATE, 0.1, reference);
    for (const t of [0.2345, 0.5, 0.777]) {
      triggeredWindow(SINE, RATE, t, out);
      expect(out[0]).toBeGreaterThanOrEqual(0);
      expect(out[0]).toBeLessThan(SAMPLE_STEP);
      expect(out[1]).toBeGreaterThan(out[0] as number);
      for (let k = 0; k < WAVE_SIZE; k++) {
        expect(Math.abs((out[k] as number) - (reference[k] as number))).toBeLessThan(SAMPLE_STEP);
      }
    }
  });

  it('starts at t itself when no crossing lies within 10 ms', () => {
    const ramp = Float32Array.from({ length: 1000 }, (_, n) => 0.1 + n / 1000);
    const out = new Float32Array(4);
    triggeredWindow(ramp, 1000, 0.25, out);
    expect(Array.from(out)).toEqual(Array.from(ramp.subarray(250, 254)));
  });

  it('reads zeros outside the buffer', () => {
    const ones = new Float32Array(100).fill(1);
    const out = new Float32Array(8);
    triggeredWindow(ones, 100, 0.96, out);
    expect(Array.from(out)).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
    triggeredWindow(ones, 100, -0.03, out);
    expect(Array.from(out)).toEqual([0, 0, 0, 1, 1, 1, 1, 1]);
  });
});
