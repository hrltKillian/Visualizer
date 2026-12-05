// Deterministic synthetic track for the landing screen and for development before real analysis
// exists: four-on-the-floor over a 16-bar loop (intro → build → drop → break), shaped exactly like
// analysis output (0..1 curves and spectrum, onset candidates, beat grid, stats, mono at 32 kHz).
import type { FeatureTimeline, HitId, OnsetList } from '../analysis/types.ts';
import { ANALYSIS_RATE, BAND_COUNT, CURVE_IDS, HIT_IDS, HOP } from '../analysis/types.ts';
import { clamp, clamp01, invLerp, lerp, mod } from '../core/math.ts';
import { createRng, hashSeed } from '../core/rng.ts';
import type { Rng } from '../core/types.ts';
import { stepEnvelope } from './envelope.ts';
import { BASE_PROFILE } from './profiles.ts';
import type { FeatureTrack } from './sampler.ts';
import { pulseAt } from './sampling.ts';

export interface DemoTrack extends FeatureTrack {
  mono: Float32Array;
}

const BEATS_PER_BAR = 4;
const SECTION_BARS = 4;
/** Four sections: intro, build, drop, break. */
const LOOP_BARS = 4 * SECTION_BARS;
const INTRO_GAIN = 0.55;
const BUILD_PEAK_GAIN = 0.9;
const DROP_GAIN = 1;
const BREAK_GAIN = 0.3;
/** Weakest onset candidate the analysis keeps. */
const MIN_STRENGTH = 0.05;
const KICK_ACCENT = 1;
const SNARE_ACCENT = 0.85;
const HAT_ACCENT = 0.45;
const OPEN_HAT_ACCENT = 0.65;
// How long each hit rings in the bands it excites (seconds).
const KICK_RING_S = 0.12;
const SNARE_RING_S = 0.1;
const HAT_RING_S = 0.04;
/** Band positions (0..1 over the log-frequency axis) and widths of the excited regions. */
const BASS_BUMP = { centre: 0.12, width: 0.1 };
const MID_BUMP = { centre: 0.65, width: 0.12 };
const HIGH_BUMP = { centre: 0.9, width: 0.08 };
const ENERGY_TAU_S = 1;
const MIN_FREQUENCY_HZ = 30;
const MAX_FREQUENCY_HZ = 16000;
// The synthetic curves cannot measure these: plausible club-music values.
const BEAT_CONFIDENCE = 0.95;
const BASS_RATIO = 0.55;
/** Transient share of the raw flux (TrackStats.fluxMean): the analysed drum-loop fixture reads 0.47. */
const FLUX_MEAN = 0.47;
// Curves are rescaled like the analysis does it (track-relative percentiles).
const LOW_PERCENTILE = 0.05;
const HIGH_PERCENTILE = 0.98;
// A quiet pad keeps the scope alive between hits. Its period is a whole number of samples
// (32 kHz / 256 = 125 Hz), so one precomputed cycle is enough.
const PAD_PERIOD = 256;
const PAD_GAIN = 0.12;

/** A drum hit as per-sample tables: a fixed tone plus an envelope for white noise. */
interface Voice {
  gain: number;
  tone: Float32Array;
  noise: Float32Array | null;
}

type Shape = (tau: number) => number;

function voice(lengthS: number, gain: number, tone: Shape, noise: Shape | null): Voice {
  const table = (shape: Shape): Float32Array =>
    Float32Array.from({ length: Math.round(lengthS * ANALYSIS_RATE) }, (_, n) =>
      shape(n / ANALYSIS_RATE),
    );
  return { gain, tone: table(tone), noise: noise === null ? null : table(noise) };
}

export function createDemoTrack(durationS = 64, bpm = 128): DemoTrack {
  const rng = createRng(hashSeed('demoTrack', durationS, bpm));
  const period = 60 / bpm;
  const barS = period * BEATS_PER_BAR;
  const gainAt = (t: number): number => sectionGain(t / barS);
  const beatTimes = grid(durationS, period);
  const onsets = makeOnsets(beatTimes, grid(durationS, period / 2), gainAt, rng);
  const hop = HOP / ANALYSIS_RATE;
  const frames = Math.floor(durationS / hop) + 1;
  const { spectrum, curves } = renderFrames(frames, hop, barS, onsets);
  const mean = (curve: Float32Array): number => curve.reduce((sum, v) => sum + v, 0) / frames;
  const acceptedRate = (id: HitId): number =>
    onsets[id].strengths.filter((s) => s >= BASE_PROFILE.onsetThreshold[id]).length / durationS;

  const timeline: FeatureTimeline = {
    version: 1,
    hop,
    frames,
    duration: durationS,
    bandEdgesHz: Float32Array.from({ length: BAND_COUNT + 1 }, (_, i) =>
      logFrequency(i / BAND_COUNT),
    ),
    spectrum,
    curves,
    onsets,
    beats: { times: Float64Array.from(beatTimes), bpm, confidence: BEAT_CONFIDENCE, downbeat: 0 },
    stats: {
      duration: durationS,
      bpm,
      beatConfidence: BEAT_CONFIDENCE,
      onsetRate: {
        kick: acceptedRate('kick'),
        snare: acceptedRate('snare'),
        hat: acceptedRate('hat'),
      },
      dynamicRangeDb: 20 * Math.log10(DROP_GAIN / BREAK_GAIN),
      bassRatio: BASS_RATIO,
      meanLevel: mean(curves.level),
      fluxMean: FLUX_MEAN,
    },
    sections: null,
  };
  return {
    timeline,
    mono: synthesizeMono(durationS, onsets, gainAt, rng),
    sampleRate: ANALYSIS_RATE,
  };
}

/** Loudness of the arrangement at a position in bars: intro, build (ramping up), drop, break. */
function sectionGain(bars: number): number {
  const bar = mod(bars, LOOP_BARS);
  if (bar < SECTION_BARS) return INTRO_GAIN;
  if (bar < 2 * SECTION_BARS) return lerp(INTRO_GAIN, BUILD_PEAK_GAIN, buildProgress(bars));
  if (bar < 3 * SECTION_BARS) return DROP_GAIN;
  return BREAK_GAIN;
}

/** 0..1 through the build section (drives the noise riser), 0 elsewhere. */
function buildProgress(bars: number): number {
  const bar = mod(bars, LOOP_BARS) - SECTION_BARS;
  return bar >= 0 && bar < SECTION_BARS ? bar / SECTION_BARS : 0;
}

/** Event times every `step` seconds from 0, strictly before `durationS`. */
function grid(durationS: number, step: number): number[] {
  return Array.from({ length: Math.ceil(durationS / step) }, (_, i) => i * step);
}

/** Hz at a 0..1 position of the log-frequency axis. */
function logFrequency(x: number): number {
  return MIN_FREQUENCY_HZ * (MAX_FREQUENCY_HZ / MIN_FREQUENCY_HZ) ** x;
}

/** Kicks on every beat, snares on beats 2 and 4, hats on 8ths (accented off-beats). */
function makeOnsets(
  beats: number[],
  eighths: number[],
  gainAt: (t: number) => number,
  rng: Rng,
): Record<HitId, OnsetList> {
  const strength = (time: number, accent: number): number =>
    clamp(gainAt(time) * accent * (0.75 + 0.25 * rng.next()), MIN_STRENGTH, 1);
  const list = (times: number[], accentOf: (i: number) => number): OnsetList => ({
    times: Float64Array.from(times),
    strengths: Float32Array.from(times, (time, i) => strength(time, accentOf(i))),
  });
  const backbeats = beats.filter((_, k) => k % BEATS_PER_BAR === 1 || k % BEATS_PER_BAR === 3);
  return {
    kick: list(beats, () => KICK_ACCENT),
    snare: list(backbeats, () => SNARE_ACCENT),
    hat: list(eighths, (i) => (i % 2 === 1 ? OPEN_HAT_ACCENT : HAT_ACCENT)),
  };
}

/** Gaussian bump of a band region, precomputed per band. */
function bandBump({ centre, width }: { centre: number; width: number }): Float32Array {
  return Float32Array.from({ length: BAND_COUNT }, (_, b) => {
    const x = b / (BAND_COUNT - 1);
    return Math.exp(-(((x - centre) / width) ** 2));
  });
}

function renderFrames(
  frames: number,
  hop: number,
  barS: number,
  onsets: Record<HitId, OnsetList>,
): Pick<FeatureTimeline, 'spectrum' | 'curves'> {
  const spectrum = new Float32Array(frames * BAND_COUNT);
  const curve = (): Float32Array => new Float32Array(frames);
  const curves = {
    level: curve(),
    energy: curve(),
    bass: curve(),
    mid: curve(),
    high: curve(),
    brightness: curve(),
    flux: curve(),
  };
  const bumps = { bass: bandBump(BASS_BUMP), mid: bandBump(MID_BUMP), high: bandBump(HIGH_BUMP) };
  for (let i = 0; i < frames; i++) {
    const t = i * hop;
    const gain = sectionGain(t / barS);
    const riser = buildProgress(t / barS);
    const kick = pulseAt(onsets.kick, t, KICK_RING_S);
    const snare = pulseAt(onsets.snare, t, SNARE_RING_S);
    const hat = pulseAt(onsets.hat, t, HAT_RING_S);
    const row = spectrum.subarray(i * BAND_COUNT, (i + 1) * BAND_COUNT);
    for (let b = 0; b < BAND_COUNT; b++) {
      const x = b / (BAND_COUNT - 1);
      // Body tilted towards the lows, a slow drift, then each hit exciting its region.
      const body = gain * (0.3 - 0.15 * x) + 0.04 * (1 + Math.sin(2 * Math.PI * (t / 9 + 2 * x)));
      const hits =
        0.75 * kick * (bumps.bass[b] as number) +
        0.55 * snare * (bumps.mid[b] as number) +
        (0.55 * hat + 0.3 * riser) * (bumps.high[b] as number);
      row[b] = clamp01(body + hits);
    }
    const drift = 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / 11);
    const bass = clamp01(0.2 * gain + 0.8 * kick);
    const mid = clamp01(0.2 * gain + 0.55 * snare + 0.1 * drift);
    const high = clamp01(0.1 * gain + 0.55 * hat + 0.35 * riser);
    curves.bass[i] = bass;
    curves.mid[i] = mid;
    curves.high[i] = high;
    curves.level[i] = clamp01(0.35 * gain + 0.35 * bass + 0.15 * mid + 0.15 * high);
    curves.brightness[i] = centroid(row);
    curves.flux[i] = i > 0 ? positiveChange(spectrum, i) : 0;
  }
  smoothEnergy(curves, hop);
  for (const id of CURVE_IDS) normalize(curves[id]);
  return { spectrum, curves };
}

/** Mean band position weighted by band value (0..1). */
function centroid(row: Float32Array): number {
  let weighted = 0;
  let total = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    const v = row[b] as number;
    weighted += v * (b / (BAND_COUNT - 1));
    total += v;
  }
  return total > 0 ? weighted / total : 0;
}

/** Summed band increases from frame i − 1 to frame i (spectral flux). */
function positiveChange(spectrum: Float32Array, i: number): number {
  let sum = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    const k = i * BAND_COUNT + b;
    sum += Math.max(0, (spectrum[k] as number) - (spectrum[k - BAND_COUNT] as number));
  }
  return sum;
}

/** Energy = slow follower of (level + bass) / 2, like the analysis' 2 s smoothing. */
function smoothEnergy(curves: FeatureTimeline['curves'], hop: number): void {
  let y = ((curves.level[0] ?? 0) + (curves.bass[0] ?? 0)) / 2;
  for (let i = 0; i < curves.energy.length; i++) {
    const x = ((curves.level[i] as number) + (curves.bass[i] as number)) / 2;
    y = stepEnvelope(y, x, hop, ENERGY_TAU_S, ENERGY_TAU_S);
    curves.energy[i] = y;
  }
}

/** Track-relative rescale in place, like the analysis: p5 reads 0, p98 reads 1, clamped. */
function normalize(curve: Float32Array): void {
  const sorted = curve.slice().sort();
  const at = (q: number): number => sorted[Math.floor(q * (sorted.length - 1))] ?? 0;
  const low = at(LOW_PERCENTILE);
  const high = at(HIGH_PERCENTILE);
  for (let i = 0; i < curve.length; i++) curve[i] = clamp01(invLerp(low, high, curve[i] as number));
}

/** Pad + one drum voice per onset, hard-limited to [−1, 1]. */
function synthesizeMono(
  durationS: number,
  onsets: Record<HitId, OnsetList>,
  gainAt: (t: number) => number,
  rng: Rng,
): Float32Array {
  const mono = new Float32Array(Math.round(durationS * ANALYSIS_RATE));
  const cycle = Float32Array.from({ length: PAD_PERIOD }, (_, n) =>
    Math.sin((2 * Math.PI * n) / PAD_PERIOD),
  );
  for (let n = 0; n < mono.length; n++) {
    mono[n] = PAD_GAIN * (cycle[n % PAD_PERIOD] as number) * gainAt(n / ANALYSIS_RATE);
  }
  const voices: Record<HitId, Voice> = {
    // Sine sweeping 155 → 45 Hz (phase integrated in closed form) with a 120 ms decay.
    kick: voice(
      0.3,
      0.8,
      (tau) =>
        Math.sin(2 * Math.PI * (45 * tau + 4.4 * (1 - Math.exp(-tau / 0.04)))) *
        Math.exp(-tau / 0.12),
      null,
    ),
    snare: voice(
      0.2,
      0.5,
      (tau) => 0.3 * Math.sin(2 * Math.PI * 190 * tau) * Math.exp(-tau / 0.04),
      (tau) => 0.7 * Math.exp(-tau / 0.06),
    ),
    hat: voice(
      0.05,
      0.25,
      () => 0,
      (tau) => Math.exp(-tau / 0.012),
    ),
  };
  for (const id of HIT_IDS) addVoice(mono, onsets[id], voices[id], rng);
  for (let n = 0; n < mono.length; n++) mono[n] = clamp(mono[n] as number, -1, 1);
  return mono;
}

function addVoice(
  mono: Float32Array,
  onsets: OnsetList,
  { gain, tone, noise }: Voice,
  rng: Rng,
): void {
  for (let e = 0; e < onsets.times.length; e++) {
    const start = Math.round((onsets.times[e] as number) * ANALYSIS_RATE);
    const amplitude = gain * (onsets.strengths[e] as number);
    const end = Math.min(start + tone.length, mono.length);
    for (let n = start; n < end; n++) {
      const k = n - start;
      const hiss = noise === null ? 0 : (noise[k] as number) * (2 * rng.next() - 1);
      mono[n] = (mono[n] as number) + amplitude * ((tone[k] as number) + hiss);
    }
  }
}
