// Deterministic synthetic signals at ANALYSIS_RATE for analysis tests: tones, seeded noise and
// event tracks whose exact event times are known. Every event starts at sample round(t · rate).
import { createRng, hashSeed } from '../../core/rng.ts';
import { ANALYSIS_RATE } from '../types.ts';

const RATE = ANALYSIS_RATE;

/** Kick/snare/hat onset times of drumLoop(), in seconds. */
export interface DrumEvents {
  kick: number[];
  snare: number[];
  hat: number[];
}

function samples(durationS: number): Float32Array {
  return new Float32Array(Math.round(durationS * RATE));
}

/** Adds `event` into `out` starting at sample round(timeS · rate), clipped at the end. */
function addAt(out: Float32Array, event: Float32Array, timeS: number): void {
  const start = Math.round(timeS * RATE);
  const end = Math.min(out.length, start + event.length);
  for (let i = start; i < end; i++) out[i] = (out[i] as number) + (event[i - start] as number);
}

/**
 * Decaying events last this many time constants (−61 dB): an event cut off while still audible
 * ends in a click of its own, which the detectors rightly report as an extra onset.
 */
const DECAY_SPAN = 7;

/** Seeded uniform noise in [−gain, gain) shaped by e^(−t/decayS), DECAY_SPAN time constants long. */
function decayingNoise(decayS: number, gain: number, seed: number): Float32Array {
  const rng = createRng(seed);
  return samples(DECAY_SPAN * decayS).map(
    (_, i) => gain * (rng.next() * 2 - 1) * Math.exp(-i / RATE / decayS),
  );
}

type FilterKind = 'bandpass' | 'highpass';

/** RBJ-cookbook biquad applied in place (band-pass with 0 dB peak gain, or high-pass). */
function biquad(x: Float32Array, kind: FilterKind, f0: number, q: number): Float32Array {
  const w0 = (2 * Math.PI * f0) / RATE;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const [b0, b1, b2] =
    kind === 'bandpass' ? [alpha, 0, -alpha] : [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i] as number;
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    x[i] = y0;
  }
  return x;
}

/** Digital silence. */
export function silence(durationS: number): Float32Array {
  return samples(durationS);
}

/** amplitude·sin(2π·f·t), starting at phase 0. */
export function sine(freqHz: number, durationS: number, amplitude = 0.5): Float32Array {
  return samples(durationS).map((_, i) => amplitude * Math.sin((2 * Math.PI * freqHz * i) / RATE));
}

/** Stationary uniform white noise in [−amplitude, amplitude), seeded (same seed, same samples). */
export function whiteNoise(durationS: number, amplitude = 0.5, seed = 1): Float32Array {
  const rng = createRng(seed);
  return samples(durationS).map(() => amplitude * (rng.next() * 2 - 1));
}

/** Sample-wise sum of signals; the result is as long as the longest one. */
export function mix(...signals: Float32Array[]): Float32Array {
  const out = new Float32Array(Math.max(0, ...signals.map((s) => s.length)));
  for (const s of signals) addAt(out, s, 0);
  return out;
}

/** The signals one after the other. */
export function concat(...signals: Float32Array[]): Float32Array {
  const out = new Float32Array(signals.reduce((n, s) => n + s.length, 0));
  let offset = 0;
  for (const s of signals) {
    out.set(s, offset);
    offset += s.length;
  }
  return out;
}

/** Beat times at a constant tempo: k · 60/bpm for k = 0, 1, … while < durationS. */
export function beatTimes(bpm: number, durationS: number): number[] {
  const times: number[] = [];
  for (let k = 0; (k * 60) / bpm < durationS; k++) times.push((k * 60) / bpm);
  return times;
}

/**
 * Beat times of a tempo that moves linearly in time from bpmFrom (t = 0) to bpmTo (t = durationS):
 * beat k sits where the integrated beat phase (bpmFrom·t + (bpmTo − bpmFrom)·t²/(2·durationS)) / 60
 * reaches k. Starts at 0, stops before durationS.
 */
export function rampTimes(bpmFrom: number, bpmTo: number, durationS: number): number[] {
  const a = (bpmTo - bpmFrom) / (120 * durationS);
  const b = bpmFrom / 60;
  const times: number[] = [];
  for (let k = 0; ; k++) {
    const t = a === 0 ? k / b : (-b + Math.sqrt(b * b + 4 * a * k)) / (2 * a);
    if (t >= durationS) return times;
    times.push(t);
  }
}

/** Identical broadband clicks (noise, 1 ms decay, peak < 0.8) starting at each of `timesS`. */
export function clicks(timesS: readonly number[], durationS: number): Float32Array {
  const out = samples(durationS);
  const click = decayingNoise(0.001, 0.8, hashSeed('click'));
  for (const t of timesS) addAt(out, click, t);
  return out;
}

/** Clicks on every beat of beatTimes(bpm, durationS). */
export function clickTrack(bpm: number, durationS: number): Float32Array {
  return clicks(beatTimes(bpm, durationS), durationS);
}

/** Clicks on every beat of rampTimes(bpmFrom, bpmTo, durationS). */
export function tempoRamp(bpmFrom: number, bpmTo: number, durationS: number): Float32Array {
  return clicks(rampTimes(bpmFrom, bpmTo, durationS), durationS);
}

/** White-noise bursts (instant attack, 25 ms decay, peak < 0.6) starting at each of `timesS`. */
export function noiseBursts(timesS: readonly number[], durationS: number): Float32Array {
  const out = samples(durationS);
  timesS.forEach((t, i) => {
    addAt(out, decayingNoise(0.025, 0.6, hashSeed('burst', i)), t);
  });
  return out;
}

/**
 * Event times of drumLoop(bpm, durationS): kick on every beat (beatTimes), snare on beats 2 and 4
 * of each bar (odd beat indices), hat on every eighth note (k · 30/bpm).
 */
export function drumLoopEvents(bpm: number, durationS: number): DrumEvents {
  const beats = beatTimes(bpm, durationS);
  return {
    kick: beats,
    snare: beats.filter((_, k) => k % 2 === 1),
    hat: beatTimes(bpm * 2, durationS),
  };
}

const KICK_DECAY_S = 0.12;

/** Kick: sine sweeping ~120 → 50 Hz (40 ms time constant), 120 ms decay, peak 0.9. */
function kick(): Float32Array {
  const out = samples(DECAY_SPAN * KICK_DECAY_S);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    out[i] = 0.9 * Math.exp(-t / KICK_DECAY_S) * Math.sin(phase);
    phase += (2 * Math.PI * (50 + 70 * Math.exp(-t / 0.04))) / RATE;
  }
  return out;
}

/**
 * A drum loop (exact times: drumLoopEvents): kick = the kick() sweep on every beat, snare =
 * noise band-passed around 2 kHz (1–4 kHz, 50 ms decay) on beats 2 and 4, hat = noise
 * high-passed at 7 kHz (12 ms decay) on eighths. No held bass note: the kick tail (50 Hz) would
 * beat against it, a real low-end swell the kick detector reports between the generator's events.
 */
export function drumLoop(bpm: number, durationS: number): Float32Array {
  const events = drumLoopEvents(bpm, durationS);
  const out = samples(durationS);
  const kickSound = kick();
  const snare = biquad(decayingNoise(0.05, 0.8, hashSeed('snare')), 'bandpass', 2000, 0.67);
  const hat = biquad(decayingNoise(0.012, 0.4, hashSeed('hat')), 'highpass', 7000, Math.SQRT1_2);
  for (const t of events.kick) addAt(out, kickSound, t);
  for (const t of events.snare) addAt(out, snare, t);
  for (const t of events.hat) addAt(out, hat, t);
  return out;
}

/**
 * The "calm" reference: a soft A major chord (220, 277.18, 329.63, 440 Hz, 0.08 each) with a 3 s
 * raised-cosine fade-in and a slow 8 s swell (±30 %). No transients, no events.
 */
export function pad(durationS: number): Float32Array {
  const freqs = [220, 277.18, 329.63, 440];
  return samples(durationS).map((_, i) => {
    const t = i / RATE;
    const fadeIn = t < 3 ? 0.5 - 0.5 * Math.cos((Math.PI * t) / 3) : 1;
    const swell = 0.7 + 0.3 * Math.sin((2 * Math.PI * t) / 8);
    let sum = 0;
    for (const f of freqs) sum += 0.08 * Math.sin(2 * Math.PI * f * t);
    return fadeIn * swell * sum;
  });
}
