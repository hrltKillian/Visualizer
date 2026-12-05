import { describe, expect, it } from 'vitest';
import { DB_FLOOR } from './bands.ts';
import { noiseBursts, silence, sine, whiteNoise } from './fixtures/signals.ts';
import { runStft } from './stft.ts';
import { ANALYSIS_RATE, BAND_COUNT, HIT_IDS, HOP } from './types.ts';

function argmax(values: Float32Array, from: number, to: number): number {
  let best = from;
  for (let i = from; i < to; i++) if ((values[i] as number) > (values[best] as number)) best = i;
  return best;
}

function sum(values: Float32Array): number {
  return values.reduce((a, b) => a + b, 0);
}

/** A sine that is silent before `onsetS` (an abrupt start). */
function sineFrom(freqHz: number, onsetS: number, durationS: number): Float32Array {
  const x = sine(freqHz, durationS);
  x.fill(0, 0, Math.round(onsetS * ANALYSIS_RATE));
  return x;
}

describe('runStft', () => {
  it('rejects any rate but ANALYSIS_RATE', () => {
    expect(() => runStft(new Float32Array(1000), 44100)).toThrow(/32000/);
  });

  it('has one frame per hop, frame i centred on sample i·HOP', () => {
    for (const [samples, frames] of [
      [0, 0],
      [1, 1],
      [HOP, 1],
      [HOP + 1, 2],
      [ANALYSIS_RATE, 100],
    ] as const) {
      const s = runStft(new Float32Array(samples), ANALYSIS_RATE);
      expect(s.frames).toBe(frames);
      expect(s.bandDb).toHaveLength(frames * BAND_COUNT);
      expect(s.levelDb).toHaveLength(frames);
      expect(s.detectorFlux.hat).toHaveLength(frames);
    }
    expect(runStft(new Float32Array(1), ANALYSIS_RATE).bandEdgesHz).toHaveLength(BAND_COUNT + 1);
    // The windowed power of an impulse peaks in the frame whose window is centred on it (a frame
    // STARTING at i·HOP would peak 3 frames early).
    const impulse = new Float32Array(ANALYSIS_RATE);
    impulse[50 * HOP] = 1;
    const s = runStft(impulse, ANALYSIS_RATE);
    expect(argmax(s.macroDb.high, 0, s.frames)).toBe(50);
  });

  it('reads no flux while the window still reaches before the track (a steady start)', () => {
    for (const x of [sine(330, 1, 0.07), whiteNoise(1)]) {
      const s = runStft(x, ANALYSIS_RATE);
      for (const values of [s.flux, ...HIT_IDS.map((id) => s.detectorFlux[id])]) {
        // Frames 0–3 start before sample 0, where the zero padding would read as a rise: they hold
        // frame 4, the first complete frame.
        expect([...values.subarray(0, 4)]).toEqual(Array(4).fill(values[4]));
        // Frame 4 is no rise from a filling window: it stays within the steady state that follows.
        expect(values[4] as number).toBeLessThanOrEqual(Math.max(...values.subarray(10)) + 1e-3);
      }
    }
  });

  it('reads silence as floored dB, zero flux and zero centroid (no NaN, no −Infinity)', () => {
    const s = runStft(silence(1), ANALYSIS_RATE);
    const all = [
      s.bandDb,
      s.levelDb,
      s.macroDb.bass,
      s.macroDb.mid,
      s.macroDb.high,
      s.centroidHz,
      s.flux,
      ...HIT_IDS.map((id) => s.detectorFlux[id]),
    ];
    for (const values of all) for (const v of values) expect(Number.isFinite(v)).toBe(true);
    expect(new Set(s.bandDb)).toEqual(new Set([DB_FLOOR]));
    expect(new Set(s.levelDb)).toEqual(new Set([DB_FLOOR]));
    expect(sum(s.flux)).toBe(0);
    expect(sum(s.centroidHz)).toBe(0);
  });

  it('measures a 1 kHz sine: level, calibrated spectrum, macro balance, centroid', () => {
    const s = runStft(sine(1000, 1, 0.5), ANALYSIS_RATE);
    const i = 50;
    // RMS of a sine of amplitude A is A/√2.
    expect(s.levelDb[i]).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 1);
    // 1 kHz is exactly bin 64 and |X| is normalised to the amplitude A: Hann leaks A/2 into bins
    // 63 and 65, so the band power is A² + 2·A²/4 = 1.5·A².
    expect(s.macroDb.mid[i]).toBeCloseTo(10 * Math.log10(0.25 * 1.5), 1);
    expect(s.macroDb.mid[i] as number).toBeGreaterThan((s.macroDb.bass[i] as number) + 60);
    expect(s.macroDb.mid[i] as number).toBeGreaterThan((s.macroDb.high[i] as number) + 60);
    expect(s.centroidHz[i]).toBeCloseTo(1000, -1);
    const bands = s.bandDb.subarray(i * BAND_COUNT, (i + 1) * BAND_COUNT);
    const loudest = argmax(bands, 0, BAND_COUNT);
    expect(s.bandEdgesHz[loudest] as number).toBeLessThanOrEqual(1000);
    expect(s.bandEdgesHz[loudest + 1] as number).toBeGreaterThan(1000);
  });

  it('peaks total and hat flux at noise-burst onsets and stays at 0 in the silence between', () => {
    const onsets = [0.5, 1.2];
    const s = runStft(noiseBursts(onsets, 2), ANALYSIS_RATE);
    for (const t of onsets) {
      const frame = Math.round((t * ANALYSIS_RATE) / HOP);
      for (const values of [s.flux, s.detectorFlux.hat, s.detectorFlux.snare]) {
        expect(Math.abs(argmax(values, frame - 10, frame + 10) - frame)).toBeLessThanOrEqual(3);
      }
    }
    // Frame 30 (0.3 s) sees nothing: its window ends 32 ms later, before the first burst.
    expect(s.flux[30]).toBe(0);
    for (const v of s.flux) expect(v).toBeGreaterThanOrEqual(0);
  });

  it('routes a low onset to the kick detector and a high one to the hat detector', () => {
    const low = runStft(sineFrom(80, 0.5, 1), ANALYSIS_RATE).detectorFlux;
    const high = runStft(sineFrom(10000, 0.5, 1), ANALYSIS_RATE).detectorFlux;
    expect(sum(low.kick)).toBeGreaterThan(3 * sum(low.hat));
    expect(sum(high.hat)).toBeGreaterThan(3 * sum(high.kick));
  });

  it('reports progress about every 5 %, increasing, ending at 1', () => {
    const ratios: number[] = [];
    runStft(silence(2), ANALYSIS_RATE, (r) => ratios.push(r));
    expect(ratios.length).toBeGreaterThanOrEqual(19);
    expect(ratios.length).toBeLessThanOrEqual(21);
    for (let i = 1; i < ratios.length; i++) {
      expect(ratios[i] as number).toBeGreaterThan(ratios[i - 1] as number);
    }
    expect(ratios.at(-1)).toBe(1);
  });
});
