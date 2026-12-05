// Beat grid of a whole track: global tempo (autocorrelation × tempo prior), Ellis 2007
// dynamic-programming tracker (follows drift), then bpm, confidence and the downbeat offset.
import { clamp01, lastIndexAtOrBefore } from '../core/math.ts';
import { percentile } from './normalize.ts';
import type { BeatGrid, OnsetList } from './types.ts';

const MIN_BPM = 30;
const MAX_BPM = 300;
/** The tempo prior: a Gaussian in log2(bpm) centred on 120 BPM, one octave wide (librosa's). */
const PRIOR_BPM = 120;
const PRIOR_OCTAVES = 1;
/**
 * The tempo search reads the envelope smoothed by a Gaussian of this σ (frames): a real period is
 * never a whole number of hops, so clicks land one frame early or late and would otherwise split
 * the autocorrelation peak of the true lag while a whole-number multiple of it stays sharp.
 */
const TEMPO_SMOOTH_FRAMES = 2;
/** Ellis's transition cost weight: how strongly the tracker sticks to the global period. */
const TIGHTNESS = 100;
/** Leading/trailing beats weaker than this × the RMS envelope at beats are dropped (librosa). */
const TRIM_RATIO = 0.5;
/** Fewer beats than this is no grid at all. */
const MIN_BEATS = 4;
/**
 * Confidence mapping of the on-beat / off-beat envelope ratio. An envelope with no pulse still
 * scores about 3, because the tracker may shift each beat by ~10 % of a period onto the strongest
 * nearby frame (measured through runStft: white noise 3.2, sustained pads 3.1; synthetic drum
 * loops >= 20). So 3 maps to 0 and 8 to a fully clear pulse.
 */
const NO_PULSE_RATIO = 3;
const FULL_PULSE_RATIO = 8;
/**
 * Mean envelope at the beats that counts as a fully audible pulse: one detector's full onset. The
 * contrast and the regularity are relative, so they also find the leakage wobble of a clean pad
 * (on-beat mean ≈ 0.1, measured through analyzeTrack) as regular as a drum loop (≈ 3.3).
 */
const SALIENT_ON_BEAT = 1;
/** Inter-beat jitter (coefficient of variation) that counts as no regular pulse at all. */
const MAX_IBI_CV = 0.1;
/**
 * The bpm reads the median duration of this many consecutive beats: one beat time is quantised to
 * the hop, so a single 128 BPM interval reads 46 or 47 frames (130.4 or 127.7 BPM).
 */
const BPM_SPAN_BEATS = 16;
const BEATS_PER_BAR = 4;
/** How far from a beat a kick onset still counts for the downbeat (seconds). */
const DOWNBEAT_NEAR_S = 0.05;
/** The bass rise is read between ± this around the beat (seconds). */
const BASS_RISE_S = 0.05;
const BASS_RISE_WEIGHT = 0.5;

/** A fresh empty grid: its times array may be transferred, so it is never shared. */
function noBeats(): BeatGrid {
  return { times: new Float64Array(0), bpm: 0, confidence: 0, downbeat: 0 };
}

/**
 * The envelope the tracker reads: the sum of the band onset envelopes (the three detectors and the
 * global flux), each clamped to 0..1 so one outlier cannot dominate. Range 0..bands.length.
 */
export function beatEnvelope(bands: readonly Float32Array[]): Float32Array {
  const sum = new Float32Array(bands[0]?.length ?? 0);
  for (const band of bands) {
    for (let i = 0; i < sum.length; i++) sum[i] = (sum[i] as number) + Math.min(band[i] ?? 0, 1);
  }
  return sum;
}

/**
 * Global tempo in BPM from a summary autocorrelation: each band envelope is smoothed and
 * mean-removed, its autocorrelation over 30–300 BPM lags is normalised by its own energy, and the
 * bands are summed, so every band votes once — a melodic 3-against-2 figure in the snare band
 * cannot outvote the pulse the kick, hat and flux agree on (a real trance track read 91 instead of
 * 136 BPM from the plain sum). Weighted by the log2-Gaussian prior, peak refined by parabolic
 * interpolation. On pure click trains the prior keeps 90 and 160 BPM (0.42 octave from 120) over
 * their half/double tempos. Returns 0 when no band has periodicity.
 */
export function estimateTempo(bands: readonly Float32Array[], hop: number): number {
  const length = bands[0]?.length ?? 0;
  const minLag = Math.max(2, Math.floor(60 / (MAX_BPM * hop)));
  const maxLag = Math.min(length - 2, Math.ceil(60 / (MIN_BPM * hop)));
  if (maxLag <= minLag) return 0;
  // summary[k] is lag minLag − 1 + k: one extra lag on each side for the parabola.
  const summary = new Float64Array(maxLag - minLag + 3);
  for (const band of bands) addNormalisedAcf(summary, band, minLag - 1);
  for (let k = 0; k < summary.length; k++) {
    const octaves = Math.log2(60 / ((minLag - 1 + k) * hop) / PRIOR_BPM) / PRIOR_OCTAVES;
    summary[k] = (summary[k] as number) * Math.exp(-0.5 * octaves * octaves);
  }
  let best = 1;
  for (let k = 2; k < summary.length - 1; k++) {
    if ((summary[k] as number) > (summary[best] as number)) best = k;
  }
  if (!((summary[best] as number) > 0)) return 0;
  const lag = minLag - 1 + best + parabolicOffset(summary, best);
  return 60 / (lag * hop);
}

/** Adds the band's autocorrelation at lags firstLag… to `out`, divided by its zero-lag energy. */
function addNormalisedAcf(out: Float64Array, band: Float32Array, firstLag: number): void {
  const x = gaussianSmooth(band, TEMPO_SMOOTH_FRAMES);
  const avg = x.reduce((sum, v) => sum + v, 0) / Math.max(x.length, 1);
  let energy = 0;
  for (let i = 0; i < x.length; i++) {
    x[i] = (x[i] as number) - avg;
    energy += (x[i] as number) ** 2;
  }
  energy /= Math.max(x.length, 1);
  // A silent or constant band has no periodicity to vote for.
  if (!(energy > 0)) return;
  for (let k = 0; k < out.length; k++) {
    const lag = firstLag + k;
    let acf = 0;
    for (let i = lag; i < x.length; i++) acf += (x[i] as number) * (x[i - lag] as number);
    out[k] = (out[k] as number) + acf / (x.length - lag) / energy;
  }
}

/**
 * Ellis 2007 dynamic-programming beat tracker at a global tempo: score[n] = env[n] + max over
 * m ∈ [n − 2p, n − p/2] of (score[m] − TIGHTNESS·log²((n − m)/p)), backtracked from the best
 * score in the last period (a chain may start at any frame). Each beat is then moved to the envelope
 * peak within ±1 frame, and weak leading/trailing beats (silence before and after the music) are
 * trimmed. Returns frame indices.
 */
export function trackBeats(envelope: Float32Array, hop: number, bpm: number): Int32Array {
  const n = envelope.length;
  const period = 60 / (bpm * hop);
  const minGap = Math.max(1, Math.round(period / 2));
  const maxGap = Math.round(2 * period);
  const cost = Float64Array.from({ length: maxGap - minGap + 1 }, (_, k) => {
    const ratio = Math.log((minGap + k) / period);
    return TIGHTNESS * ratio * ratio;
  });
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    // A predecessor only counts when it adds a positive score: otherwise the chain starts afresh
    // here, so the silence before the music never drags the first beat off its click.
    let best = 0;
    for (let gap = minGap; gap <= Math.min(maxGap, t); gap++) {
      const candidate = (score[t - gap] as number) - (cost[gap - minGap] as number);
      if (candidate > best) {
        best = candidate;
        back[t] = t - gap;
      }
    }
    score[t] = (envelope[t] as number) + best;
  }
  let end = n - 1;
  for (let t = Math.max(0, n - Math.round(period)); t < n; t++) {
    if ((score[t] as number) > (score[end] as number)) end = t;
  }
  const frames: number[] = [];
  for (let t = end; t >= 0; t = back[t] as number) frames.push(refinePeak(envelope, t));
  frames.reverse();
  return trimWeakEnds(envelope, frames);
}

/**
 * The whole beat grid. bpm = 60 / median inter-beat interval, the median taken over 16-beat spans
 * (see BPM_SPAN_BEATS). confidence = contrast × regularity × salience, all 0..1: contrast maps
 * the on-beat / off-beat envelope ratio (mean at beats vs mean of every frame more than one frame
 * away from a beat, between the first and last beat) linearly from 3 → 0 to 8 → 1; regularity =
 * 1 − CV(IBI) / 0.1; salience = the on-beat mean / SALIENT_ON_BEAT. downbeat = the offset o ∈ 0..3 maximising Σ over beats j ≡ o (mod 4) of (strongest kick
 * within ±50 ms + 0.5 × the bass rise across ±50 ms); ties keep the lowest offset. Silence or too
 * few beats → an empty grid (bpm 0, confidence 0, downbeat 0).
 */
export function beatGrid(
  bands: readonly Float32Array[],
  hop: number,
  kick: OnsetList,
  bass: Float32Array,
): BeatGrid {
  const tempo = estimateTempo(bands, hop);
  if (tempo === 0) return noBeats();
  const envelope = beatEnvelope(bands);
  const frames = trackBeats(envelope, hop, tempo);
  if (frames.length < MIN_BEATS) return noBeats();
  const times = Float64Array.from(frames, (f) => f * hop);
  const ibi = times.subarray(1).map((t, j) => t - (times[j] as number));
  let onBeat = 0;
  for (const f of frames) onBeat += envelope[f] as number;
  onBeat /= frames.length;
  return {
    times,
    bpm: 60 / medianInterval(times),
    confidence:
      contrast(envelope, frames, onBeat) * regularity(ibi) * clamp01(onBeat / SALIENT_ON_BEAT),
    downbeat: downbeatOffset(times, kick, bass, hop),
  };
}

function gaussianSmooth(values: Float32Array, sigma: number): Float64Array {
  const radius = Math.ceil(3 * sigma);
  const kernel = Float64Array.from({ length: 2 * radius + 1 }, (_, k) =>
    Math.exp(-0.5 * ((k - radius) / sigma) ** 2),
  );
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let weight = 0;
    for (let k = -radius; k <= radius; k++) {
      const v = values[i + k];
      if (v === undefined) continue;
      const w = kernel[k + radius] as number;
      sum += w * v;
      weight += w;
    }
    out[i] = sum / weight;
  }
  return out;
}

/** Sub-sample offset (−½..½) of the vertex of the parabola through y[i − 1], y[i], y[i + 1]. */
function parabolicOffset(y: Float64Array, i: number): number {
  const a = y[i - 1] as number;
  const b = y[i] as number;
  const c = y[i + 1] as number;
  const curvature = a - 2 * b + c;
  return curvature < 0 ? (0.5 * (a - c)) / curvature : 0;
}

function refinePeak(envelope: Float32Array, frame: number): number {
  let best = frame;
  for (const f of [frame - 1, frame + 1]) {
    if ((envelope[f] ?? Number.NEGATIVE_INFINITY) > (envelope[best] as number)) best = f;
  }
  return best;
}

function trimWeakEnds(envelope: Float32Array, frames: number[]): Int32Array {
  const at = (f: number): number => envelope[f] as number;
  const rms = Math.sqrt(frames.reduce((sum, f) => sum + at(f) ** 2, 0) / frames.length);
  const threshold = TRIM_RATIO * rms;
  let first = 0;
  let last = frames.length - 1;
  while (first <= last && at(frames[first] as number) <= threshold) first++;
  while (last >= first && at(frames[last] as number) <= threshold) last--;
  return Int32Array.from(frames.slice(first, last + 1));
}

/** On-beat (mean envelope at the beats, `onBeat`) to off-beat ratio, mapped to 0..1. */
function contrast(envelope: Float32Array, frames: Int32Array, onBeat: number): number {
  let offSum = 0;
  let offCount = 0;
  for (let j = 0; j + 1 < frames.length; j++) {
    // Frames strictly between two beats, at least two frames from both.
    for (let f = (frames[j] as number) + 2; f <= (frames[j + 1] as number) - 2; f++) {
      offSum += envelope[f] as number;
      offCount++;
    }
  }
  if (!(onBeat > 0)) return 0;
  const offBeat = offCount > 0 ? offSum / offCount : 0;
  if (!(offBeat > 0)) return 1;
  return clamp01((onBeat / offBeat - NO_PULSE_RATIO) / (FULL_PULSE_RATIO - NO_PULSE_RATIO));
}

function regularity(ibi: Float64Array): number {
  const avg = ibi.reduce((sum, v) => sum + v, 0) / ibi.length;
  const variance = ibi.reduce((sum, v) => sum + (v - avg) ** 2, 0) / ibi.length;
  return clamp01(1 - Math.sqrt(variance) / avg / MAX_IBI_CV);
}

/** Median of (t[j + span] − t[j]) / span, with span = min(BPM_SPAN_BEATS, beats − 1). */
function medianInterval(times: Float64Array): number {
  const span = Math.min(BPM_SPAN_BEATS, times.length - 1);
  const spans = times.subarray(span).map((t, j) => (t - (times[j] as number)) / span);
  return percentile(spans, 50);
}

function downbeatOffset(
  times: Float64Array,
  kick: OnsetList,
  bass: Float32Array,
  hop: number,
): BeatGrid['downbeat'] {
  const rise = Math.round(BASS_RISE_S / hop);
  const sums = [0, 0, 0, 0];
  times.forEach((t, j) => {
    const f = Math.round(t / hop);
    const before = bass[Math.max(0, f - rise)] ?? 0;
    const after = bass[Math.min(bass.length - 1, f + rise)] ?? 0;
    const o = j % BEATS_PER_BAR;
    sums[o] =
      (sums[o] as number) +
      strongestNear(kick, t, DOWNBEAT_NEAR_S) +
      BASS_RISE_WEIGHT * Math.max(0, after - before);
  });
  let best = 0;
  for (let o = 1; o < BEATS_PER_BAR; o++)
    if ((sums[o] as number) > (sums[best] as number)) best = o;
  return best as BeatGrid['downbeat'];
}

/** Strongest onset within ±`near` seconds of `t` (0 when none). */
function strongestNear(onsets: OnsetList, t: number, near: number): number {
  let strongest = 0;
  for (let i = lastIndexAtOrBefore(onsets.times, t + near); i >= 0; i--) {
    if ((onsets.times[i] as number) < t - near) break;
    strongest = Math.max(strongest, onsets.strengths[i] as number);
  }
  return strongest;
}
