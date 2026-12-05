// Frequency layout of the analysis: the 64 display bands, Hz → FFT-bin mapping, and the power → dB
// conversion every spectral measurement shares.
import { ANALYSIS_RATE, BAND_COUNT, FFT_SIZE } from './types.ts';

/** Width of one FFT bin in Hz (15.625 Hz). */
export const BIN_HZ = ANALYSIS_RATE / FFT_SIZE;
export const BAND_LOW_HZ = 30;
export const BAND_HIGH_HZ = 16000;
/** Floor of every dB value: silence reads DB_FLOOR, never −Infinity. */
export const DB_FLOOR = -100;
/**
 * Frames below this RMS level (dBFS) are silent, like the EBU R128 absolute gate: a silent intro or
 * a fade tail must not count as dynamics (stats), as a timbre (brightness) or in a curve's range.
 */
export const AUDIBLE_LEVEL_DB = -70;
/** Spectral tilt added per octave above TILT_PIVOT_HZ (and removed below it). */
const TILT_DB_PER_OCTAVE = 3;
const TILT_PIVOT_HZ = 1000;

/** Half-open FFT bin range [start, end). */
export interface BinRange {
  start: number;
  end: number;
}

export interface BandLayout {
  /** BAND_COUNT + 1 strictly increasing edges in Hz, from BAND_LOW_HZ to BAND_HIGH_HZ. */
  edgesHz: Float32Array;
  /** Per band: first bin and one-past-last bin (each band holds at least one bin). */
  binStart: Int32Array;
  binEnd: Int32Array;
  /** Per band: the tilt in dB at the band's geometric centre. */
  tiltDb: Float32Array;
}

/** Converts a power to dB, floored at DB_FLOOR (0 and denormals included). */
export function powerToDb(power: number): number {
  return power > 0 ? Math.max(10 * Math.log10(power), DB_FLOOR) : DB_FLOOR;
}

/**
 * FFT bins whose centre lies in [loHz, hiHz): bin k covers [(k − ½)·BIN_HZ, (k + ½)·BIN_HZ), so the
 * range is [round(lo/BIN_HZ), round(hi/BIN_HZ)). Contiguous Hz ranges give contiguous bin ranges.
 */
export function hzToBins(loHz: number, hiHz: number): BinRange {
  return { start: Math.round(loHz / BIN_HZ), end: Math.round(hiHz / BIN_HZ) };
}

/**
 * The 64-band layout: log-spaced from 30 Hz to 16 kHz, except that no band is narrower than one
 * bin. Low bands are therefore linear 1-bin bands (below ~150 Hz) and the remaining bands share
 * the log range: each real bar shows a distinct slice of the spectrum, never an interpolated one.
 * Returns fresh arrays (callers may transfer them).
 */
export function createBandLayout(): BandLayout {
  const edges = new Float64Array(BAND_COUNT + 1);
  edges[0] = BAND_LOW_HZ;
  for (let i = 0; i < BAND_COUNT; i++) {
    const lo = edges[i] as number;
    // Geometric step that would reach the top in the remaining bands, widened to one bin if needed.
    const logNext = lo * (BAND_HIGH_HZ / lo) ** (1 / (BAND_COUNT - i));
    edges[i + 1] = Math.max(logNext, lo + BIN_HZ);
  }
  edges[BAND_COUNT] = BAND_HIGH_HZ;

  const edgesHz = Float32Array.from(edges);
  const binStart = new Int32Array(BAND_COUNT);
  const binEnd = new Int32Array(BAND_COUNT);
  const tiltDb = new Float32Array(BAND_COUNT);
  for (let b = 0; b < BAND_COUNT; b++) {
    const lo = edgesHz[b] as number;
    const hi = edgesHz[b + 1] as number;
    const bins = hzToBins(lo, hi);
    binStart[b] = bins.start;
    binEnd[b] = bins.end;
    tiltDb[b] = TILT_DB_PER_OCTAVE * Math.log2(Math.sqrt(lo * hi) / TILT_PIVOT_HZ);
  }
  return { edgesHz, binStart, binEnd, tiltDb };
}

/**
 * Writes the tilted band levels of one power spectrum into `out[offset .. offset + BAND_COUNT)`:
 * power MEAN over each band's bins (so wide bands are not louder for being wide), dB, plus tilt,
 * floored at DB_FLOOR after the tilt so silence reads the same in every band.
 */
export function bandLevelsDb(
  power: Float64Array,
  layout: BandLayout,
  out: Float32Array,
  offset: number,
): void {
  const { binStart, binEnd, tiltDb } = layout;
  for (let b = 0; b < BAND_COUNT; b++) {
    const start = binStart[b] as number;
    const end = binEnd[b] as number;
    let sum = 0;
    for (let k = start; k < end; k++) sum += power[k] as number;
    const mean = sum / (end - start);
    out[offset + b] =
      mean > 0 ? Math.max(10 * Math.log10(mean) + (tiltDb[b] as number), DB_FLOOR) : DB_FLOOR;
  }
}
