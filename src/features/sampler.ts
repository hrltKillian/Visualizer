// Turns the precomputed timeline into one FeatureFrame per rendered frame: stateless reads at the
// heard time plus dt-based envelopes. ONE preallocated frame, mutated in place, zero allocation.
import type { BeatGrid, CurveId, FeatureTimeline, HitId, OnsetList } from '../analysis/types.ts';
import { BAND_COUNT, CURVE_IDS, WAVE_SIZE } from '../analysis/types.ts';
import { clamp, lastIndexAtOrBefore, mod } from '../core/math.ts';
import type { Tick } from '../core/types.ts';
import { stepEnvelope } from './envelope.ts';
import { keepFlashOnsets } from './flashLimiter.ts';
import { curveAt, pulseAt, spectrumAt } from './sampling.ts';
import { FEATURE_IDS, PULSE_IDS, type PulseId } from './sources.ts';
import type { BeatClock, FeatureFrame, FeatureSampler, Profile } from './types.ts';
import { triggeredWindow } from './waveform.ts';

/** What the sampler reads: the analysis plus the decoded mono used for the waveform. */
export interface FeatureTrack {
  timeline: FeatureTimeline;
  /** Mono at `sampleRate`; null when not kept (the waveform then stays flat). */
  mono: Float32Array | null;
  sampleRate: number;
}

const RECENT_COUNT = 8;
const RECENT_EMPTY = -1000;
// The safe view never moves faster than this, whatever the profile (photosensitivity).
const SAFE_ATTACK_S = 0.12;
const SAFE_RELEASE_S = 0.25;
/** Keeps phases strictly below 1 when float rounding lands exactly on the next beat. */
const MAX_PHASE = 1 - Number.EPSILON;
const BEATS_PER_BAR = 4;

type PulseLists = Record<PulseId, OnsetList>;

interface PulseView {
  value: Record<PulseId, number>;
  hit: Record<PulseId, number>;
  recent: Record<PulseId, Float32Array>;
}

function recordOf<K extends string, V>(ids: readonly K[], make: () => V): Record<K, V> {
  return Object.fromEntries(ids.map((id) => [id, make()])) as Record<K, V>;
}

function recentBuffers(): Record<PulseId, Float32Array> {
  return recordOf(PULSE_IDS, () => new Float32Array(RECENT_COUNT).fill(RECENT_EMPTY));
}

function createFrame(): FeatureFrame {
  return {
    time: 0,
    dt: 0,
    seeked: false,
    values: recordOf(FEATURE_IDS, () => 0),
    safe: recordOf(FEATURE_IDS, () => 0),
    hits: recordOf(PULSE_IDS, () => 0),
    safeHits: recordOf(PULSE_IDS, () => 0),
    recent: recentBuffers(),
    recentSafe: recentBuffers(),
    spectrum: new Float32Array(BAND_COUNT),
    waveform: new Float32Array(WAVE_SIZE),
    beat: { index: 0, phase: 0, count: 0, bar: 0, barPhase: 0, bpm: 0, confidence: 0 },
    section: null,
  };
}

/** Onsets at or above the profile thresholds; beats are events whose strength is the confidence. */
function acceptedLists(timeline: FeatureTimeline, beat: OnsetList, profile: Profile): PulseLists {
  const accept = (id: HitId): OnsetList => {
    const { times, strengths } = timeline.onsets[id];
    const keep = (_: number, i: number): boolean =>
      (strengths[i] as number) >= profile.onsetThreshold[id];
    return { times: times.filter(keep), strengths: strengths.filter(keep) };
  };
  return { kick: accept('kick'), snare: accept('snare'), hat: accept('hat'), beat };
}

export function createSampler(track: FeatureTrack, initialProfile: Profile): FeatureSampler {
  const { timeline, mono, sampleRate } = track;
  const { beats } = timeline;
  const beatEvents: OnsetList = {
    times: beats.times,
    strengths: new Float32Array(beats.times.length).fill(beats.confidence),
  };
  const frame = createFrame();
  const valueView: PulseView = { value: frame.values, hit: frame.hits, recent: frame.recent };
  const safeView: PulseView = { value: frame.safe, hit: frame.safeHits, recent: frame.recentSafe };
  const rawSpectrum = new Float32Array(BAND_COUNT);
  let profile = initialProfile;
  let accepted = acceptedLists(timeline, beatEvents, profile);
  let kept = keepFlashOnsets(accepted);
  let previousTime = 0;
  let primed = false;

  return {
    setProfile(next: Profile): void {
      profile = next;
      accepted = acceptedLists(timeline, beatEvents, profile);
      kept = keepFlashOnsets(accepted);
    },

    sample(tick: Tick): Readonly<FeatureFrame> {
      const t = tick.time;
      // Envelopes have no meaningful past after a jump (or before the first frame): snap.
      const snap = tick.seeked || !primed;
      frame.time = t;
      frame.dt = tick.dt;
      frame.seeked = tick.seeked;
      sampleCurves(frame, timeline, profile, t, tick.dt, snap);
      samplePulses(valueView, accepted, profile, t, previousTime, snap);
      samplePulses(safeView, kept, profile, t, previousTime, snap);
      sampleSpectrum(frame.spectrum, rawSpectrum, timeline, profile, t, tick.dt, snap);
      if (mono !== null) triggeredWindow(mono, sampleRate, t, frame.waveform);
      sampleBeat(frame.beat, beats, t);
      frame.values.beatPhase = frame.beat.phase;
      frame.values.barPhase = frame.beat.barPhase;
      // Eased phases: no hard reset from 1 to 0 on large surfaces.
      frame.safe.beatPhase = easeCycle(frame.beat.phase);
      frame.safe.barPhase = easeCycle(frame.beat.barPhase);
      previousTime = t;
      primed = true;
      return frame;
    },
  };
}

function sampleCurves(
  frame: FeatureFrame,
  timeline: FeatureTimeline,
  profile: Profile,
  t: number,
  dt: number,
  snap: boolean,
): void {
  // Indexed loops in the per-frame path: for-of allocates an iterator until the JIT removes it.
  for (let i = 0; i < CURVE_IDS.length; i++) {
    const id = CURVE_IDS[i] as CurveId;
    const raw = curveAt(timeline.curves[id], timeline.hop, t);
    if (snap) {
      frame.values[id] = raw;
      frame.safe[id] = raw;
      continue;
    }
    const { attack, release } = profile.envelopes[id];
    frame.values[id] = stepEnvelope(frame.values[id], raw, dt, attack, release);
    frame.safe[id] = stepEnvelope(
      frame.safe[id],
      raw,
      dt,
      Math.max(attack, SAFE_ATTACK_S),
      Math.max(release, SAFE_RELEASE_S),
    );
  }
}

/**
 * Analytic pulses s·exp(−age/τ) of the last event <= t, the hit of an event in (previous, t] and
 * the last RECENT_COUNT event times (most recent first). Using the previously sampled time rather
 * than t − dt delivers every event exactly once, and none while paused (time frozen, dt running).
 */
function samplePulses(
  view: PulseView,
  lists: PulseLists,
  profile: Profile,
  t: number,
  previousTime: number,
  snap: boolean,
): void {
  for (let i = 0; i < PULSE_IDS.length; i++) {
    const id = PULSE_IDS[i] as PulseId;
    const list = lists[id];
    const last = lastIndexAtOrBefore(list.times, t);
    const isNew = !snap && last >= 0 && (list.times[last] as number) > previousTime;
    view.value[id] = pulseAt(list, t, profile.pulseDecay[id]);
    view.hit[id] = isNew ? (list.strengths[last] as number) : 0;
    const recent = view.recent[id];
    for (let k = 0; k < RECENT_COUNT; k++) {
      recent[k] = last - k >= 0 ? (list.times[last - k] as number) : RECENT_EMPTY;
    }
  }
}

function sampleSpectrum(
  out: Float32Array,
  raw: Float32Array,
  timeline: FeatureTimeline,
  profile: Profile,
  t: number,
  dt: number,
  snap: boolean,
): void {
  spectrumAt(timeline, t, raw);
  if (snap) {
    out.set(raw);
    return;
  }
  const { attack, release } = profile.envelopes.spectrum;
  for (let b = 0; b < BAND_COUNT; b++) {
    out[b] = stepEnvelope(out[b] as number, raw[b] as number, dt, attack, release);
  }
}

/**
 * Beat j = last beat <= t; phase = (t − b_j)/(b_{j+1} − b_j). Before the first and after the last
 * tracked beat the grid is extrapolated with 60/bpm, so the clock never stops. No grid: all zero.
 */
function sampleBeat(out: BeatClock, beats: BeatGrid, t: number): void {
  const { times } = beats;
  const n = times.length;
  out.bpm = beats.bpm;
  out.confidence = beats.confidence;
  if (n === 0 || beats.bpm <= 0) {
    out.index = 0;
    out.phase = 0;
    out.count = 0;
    out.bar = 0;
    out.barPhase = 0;
    return;
  }
  const period = 60 / beats.bpm;
  let index = lastIndexAtOrBefore(times, t);
  let start: number;
  let end: number;
  if (index < 0 || index === n - 1) {
    const anchorIndex = index < 0 ? 0 : n - 1;
    const anchor = times[anchorIndex] as number;
    const steps = Math.floor((t - anchor) / period);
    index = anchorIndex + steps;
    start = anchor + steps * period;
    end = start + period;
  } else {
    start = times[index] as number;
    end = times[index + 1] as number;
  }
  const phase = clamp((t - start) / (end - start), 0, MAX_PHASE);
  const fromDownbeat = index - beats.downbeat;
  out.index = index;
  out.phase = phase;
  out.count = index + phase;
  out.bar = Math.floor(fromDownbeat / BEATS_PER_BAR);
  out.barPhase = (mod(fromDownbeat, BEATS_PER_BAR) + phase) / BEATS_PER_BAR;
}

/** 0 → 1 → 0 over one cycle, smooth at the wrap. */
function easeCycle(phase: number): number {
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
}
