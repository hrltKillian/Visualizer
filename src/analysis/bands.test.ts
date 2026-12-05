import { describe, expect, it } from 'vitest';
import { BIN_HZ, bandLevelsDb, createBandLayout, DB_FLOOR, hzToBins, powerToDb } from './bands.ts';
import { BAND_COUNT, FFT_SIZE } from './types.ts';

const layout = createBandLayout();

function bandOf(hz: number): number {
  return layout.edgesHz.findIndex((edge, i) => hz >= edge && hz < (layout.edgesHz[i + 1] ?? 0));
}

describe('createBandLayout', () => {
  it('has strictly increasing edges from 30 Hz to 16 kHz', () => {
    const { edgesHz } = layout;
    expect(edgesHz).toHaveLength(BAND_COUNT + 1);
    expect(edgesHz[0]).toBe(30);
    expect(edgesHz[BAND_COUNT]).toBe(16000);
    for (let i = 0; i < BAND_COUNT; i++) {
      expect(edgesHz[i + 1] as number).toBeGreaterThan(edgesHz[i] as number);
    }
  });

  it('gives every band at least one bin, contiguous and never shared', () => {
    for (let b = 0; b < BAND_COUNT; b++) {
      expect(layout.binEnd[b] as number).toBeGreaterThan(layout.binStart[b] as number);
      if (b > 0) expect(layout.binStart[b]).toBe(layout.binEnd[b - 1]);
    }
    expect(layout.binStart[0]).toBe(2);
    expect(layout.binEnd[BAND_COUNT - 1]).toBe(FFT_SIZE / 2);
  });

  it('uses linear 1-bin bands in the bass and log-spaced bands above', () => {
    for (let b = 0; b < 8; b++)
      expect((layout.binEnd[b] as number) - (layout.binStart[b] as number)).toBe(1);
    const ratio = (b: number): number =>
      (layout.edgesHz[b + 1] as number) / (layout.edgesHz[b] as number);
    expect(ratio(40)).toBeCloseTo(ratio(60), 3);
  });

  it('tilts by +3 dB per octave around 1 kHz', () => {
    const below = bandOf(500);
    const above = bandOf(2000);
    expect(layout.tiltDb[below] as number).toBeLessThan(0);
    expect(layout.tiltDb[above] as number).toBeGreaterThan(0);
    expect(Math.abs(layout.tiltDb[bandOf(1000)] as number)).toBeLessThan(0.5);
    expect(layout.tiltDb[63] as number).toBeCloseTo(
      3 * Math.log2(Math.sqrt(14733.5 * 16000) / 1000),
      1,
    );
  });

  it('returns fresh arrays on every call', () => {
    expect(createBandLayout().edgesHz).not.toBe(layout.edgesHz);
  });
});

describe('hzToBins', () => {
  it('maps the macro and detector ranges to bin ranges', () => {
    expect(hzToBins(30, 150)).toEqual({ start: 2, end: 10 });
    expect(hzToBins(2000, 16000)).toEqual({ start: 128, end: 1024 });
    expect(hzToBins(40, 120)).toEqual({ start: 3, end: 8 });
  });

  it('keeps contiguous Hz ranges contiguous in bins', () => {
    expect(hzToBins(30, 150).end).toBe(hzToBins(150, 2000).start);
    expect(hzToBins(150, 2000).end).toBe(hzToBins(2000, 16000).start);
  });
});

describe('bandLevelsDb', () => {
  it('puts a single bin of power in the band that holds it', () => {
    for (const hz of [62.5, 250, 1000, 5000, 12000]) {
      const power = new Float64Array(FFT_SIZE / 2 + 1);
      power[Math.round(hz / BIN_HZ)] = 1;
      const out = new Float32Array(BAND_COUNT);
      bandLevelsDb(power, layout, out, 0);
      const loudest = out.indexOf(Math.max(...out));
      expect(loudest).toBe(bandOf(hz));
    }
  });

  it('averages power (not sums) and floors silence after the tilt', () => {
    const power = new Float64Array(FFT_SIZE / 2 + 1).fill(1);
    const out = new Float32Array(BAND_COUNT + 2);
    bandLevelsDb(power, layout, out, 2);
    for (let b = 0; b < BAND_COUNT; b++)
      expect(out[b + 2]).toBeCloseTo(layout.tiltDb[b] as number, 5);
    bandLevelsDb(new Float64Array(FFT_SIZE / 2 + 1), layout, out, 2);
    for (let b = 0; b < BAND_COUNT; b++) expect(out[b + 2]).toBe(DB_FLOOR);
  });
});

describe('powerToDb', () => {
  it('converts and floors without −Infinity', () => {
    expect(powerToDb(1)).toBe(0);
    expect(powerToDb(0.01)).toBeCloseTo(-20, 9);
    expect(powerToDb(0)).toBe(DB_FLOOR);
    expect(powerToDb(1e-30)).toBe(DB_FLOOR);
  });
});
