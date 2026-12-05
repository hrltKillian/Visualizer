// The STFT pass: turns the whole mono track into raw per-frame spectral measurements (band levels,
// RMS, macro bands, centroid, log-magnitude flux). Preallocated typed arrays, no per-frame allocation.
import {
  BAND_HIGH_HZ,
  BAND_LOW_HZ,
  BIN_HZ,
  type BinRange,
  bandLevelsDb,
  createBandLayout,
  hzToBins,
  powerToDb,
} from './bands.ts';
import { createRealFft } from './fft.ts';
import { hann } from './hann.ts';
import type { HitId, SpectralFrames } from './types.ts';
import { ANALYSIS_RATE, BAND_COUNT, FFT_SIZE, HIT_IDS, HOP } from './types.ts';

type MacroId = keyof SpectralFrames['macroDb'];

const MACRO_IDS = ['bass', 'mid', 'high'] as const satisfies readonly MacroId[];
const MACRO_HZ: Readonly<Record<MacroId, readonly [number, number]>> = {
  bass: [30, 150],
  mid: [150, 2000],
  high: [2000, 16000],
};
const DETECTOR_HZ: Readonly<Record<HitId, readonly [number, number]>> = {
  kick: [40, 120],
  snare: [1000, 4000],
  hat: [7000, 16000],
};
/**
 * Flux compresses magnitudes as log(1 + FLUX_GAIN·|X|), with |X| normalised so a full-scale sine
 * reads 1. FIXED (never track-relative) so flux keeps one scale across tracks: −60 dB adds log 2,
 * quieter bins barely count and loud ones grow logarithmically.
 */
const FLUX_GAIN = 1000;
/**
 * Per-bin flux below this is measurement noise, not activity: the leakage of a clean pad into an
 * empty band wobbles by ≈ 0.01–0.02 nats per bin, while real hits rise by 0.4–1 (synthetic drums
 * and clicks at full level; a kick 40 dB down still 0.37). Floors every flux normalisation.
 */
export const FLUX_FLOOR = 0.1;
const PROGRESS_STEPS = 20;
/** Frames whose window starts before the track (zero padded): 0, 1, 2 and 3. */
const FILLING_FRAMES = Math.ceil(FFT_SIZE / 2 / HOP);

/**
 * Runs the STFT over `mono` (ANALYSIS_RATE Hz). Frame i is centred on sample i·HOP (zero padding of
 * FFT_SIZE/2 on both sides) and windowed by a Hann scaled so a full-scale sine reads 0 dB in its
 * bin. `levelDb` is the RMS of the UNwindowed 2048-sample frame (padding counts as silence) in dB.
 * Flux is the MEAN over bins 30 Hz–16 kHz (detector flux: over the detector's bins) of the positive
 * increase of the log-compressed magnitude since the previous frame, so every flux reads in nats
 * per bin whatever its bin count; it is 0 in the frames whose window starts before the track.
 * The centroid is magnitude-weighted over the same bins. `onProgress` gets the done ratio about
 * every 5 %.
 */
export function runStft(
  mono: Float32Array,
  sampleRate: number,
  onProgress?: (ratio: number) => void,
): SpectralFrames {
  if (sampleRate !== ANALYSIS_RATE) {
    throw new Error(`runStft expects ${ANALYSIS_RATE} Hz audio, got ${sampleRate} Hz`);
  }
  const length = mono.length;
  const frames = length === 0 ? 0 : Math.floor((length - 1) / HOP) + 1;
  const layout = createBandLayout();
  const fft = createRealFft(FFT_SIZE);
  const taper = hann(FFT_SIZE);
  const gain = 2 / taper.reduce((a, b) => a + b, 0);
  for (let n = 0; n < FFT_SIZE; n++) taper[n] = (taper[n] as number) * gain;

  const frame = new Float64Array(FFT_SIZE);
  const power = new Float64Array(FFT_SIZE / 2 + 1);
  let logMag = new Float64Array(FFT_SIZE / 2 + 1);
  let prevLogMag = new Float64Array(FFT_SIZE / 2 + 1);
  const spectral = hzToBins(BAND_LOW_HZ, BAND_HIGH_HZ);
  const spectralBins = spectral.end - spectral.start;
  const macroBins = binsOf(MACRO_HZ);
  const detectorBins = binsOf(DETECTOR_HZ);

  const bandDb = new Float32Array(frames * BAND_COUNT);
  const levelDb = new Float32Array(frames);
  const centroidHz = new Float32Array(frames);
  const flux = new Float32Array(frames);
  const macroDb: Record<MacroId, Float32Array> = {
    bass: new Float32Array(frames),
    mid: new Float32Array(frames),
    high: new Float32Array(frames),
  };
  const detectorFlux: Record<HitId, Float32Array> = {
    kick: new Float32Array(frames),
    snare: new Float32Array(frames),
    hat: new Float32Array(frames),
  };
  const progressStep = Math.max(1, Math.ceil(frames / PROGRESS_STEPS));

  for (let i = 0; i < frames; i++) {
    // Samples [first, first + FFT_SIZE) of the track; only [n0, n1) of the frame exists.
    const first = i * HOP - FFT_SIZE / 2;
    const n0 = Math.max(0, -first);
    const n1 = Math.min(FFT_SIZE, length - first);
    frame.fill(0, 0, n0);
    frame.fill(0, n1);
    let sumSquares = 0;
    for (let n = n0; n < n1; n++) {
      const x = mono[first + n] as number;
      sumSquares += x * x;
      frame[n] = x * (taper[n] as number);
    }
    levelDb[i] = powerToDb(sumSquares / FFT_SIZE);
    fft.power(frame, power);

    let positive = 0;
    let magSum = 0;
    let weighted = 0;
    for (let k = spectral.start; k < spectral.end; k++) {
      const mag = Math.sqrt(power[k] as number);
      const value = Math.log1p(FLUX_GAIN * mag);
      // Branchless on purpose: the sign of a rise is random per bin and mispredicts (~2× slower).
      positive += Math.max(value - (prevLogMag[k] as number), 0);
      logMag[k] = value;
      magSum += mag;
      weighted += mag * k;
    }
    flux[i] = positive / spectralBins;
    centroidHz[i] = magSum > 0 ? (weighted / magSum) * BIN_HZ : 0;
    for (const id of HIT_IDS) {
      detectorFlux[id][i] = positiveRise(logMag, prevLogMag, detectorBins[id]);
    }
    for (const id of MACRO_IDS) {
      macroDb[id][i] = powerToDb(sumRange(power, macroBins[id]));
    }
    bandLevelsDb(power, layout, bandDb, i * BAND_COUNT);

    const swap = prevLogMag;
    prevLogMag = logMag;
    logMag = swap;
    if (onProgress && ((i + 1) % progressStep === 0 || i + 1 === frames)) {
      onProgress((i + 1) / frames);
    }
  }
  // While the window still reaches before the track (the first 32 ms), the zero padding makes any
  // start read as a rise, even a steady pad or a noise floor already playing. Those frames hold
  // the first complete frame's flux: zeros there would drag the onset detrend down and let
  // stationary noise read as a hit just after the start.
  for (const values of [flux, ...HIT_IDS.map((id) => detectorFlux[id])]) {
    values.fill(
      frames > FILLING_FRAMES ? (values[FILLING_FRAMES] as number) : 0,
      0,
      FILLING_FRAMES,
    );
  }

  return {
    frames,
    bandEdgesHz: layout.edgesHz,
    bandDb,
    levelDb,
    macroDb,
    centroidHz,
    flux,
    detectorFlux,
  };
}

function binsOf<K extends string>(
  ranges: Readonly<Record<K, readonly [number, number]>>,
): Record<K, BinRange> {
  const out = {} as Record<K, BinRange>;
  for (const id of Object.keys(ranges) as K[]) out[id] = hzToBins(ranges[id][0], ranges[id][1]);
  return out;
}

function sumRange(values: Float64Array, { start, end }: BinRange): number {
  let sum = 0;
  for (let k = start; k < end; k++) sum += values[k] as number;
  return sum;
}

/** Mean positive rise per bin of `cur` over `prev` in [start, end). */
function positiveRise(cur: Float64Array, prev: Float64Array, { start, end }: BinRange): number {
  let sum = 0;
  for (let k = start; k < end; k++) {
    sum += Math.max((cur[k] as number) - (prev[k] as number), 0);
  }
  return sum / (end - start);
}
