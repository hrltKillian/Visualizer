// Runs one cancellable track load at a time: source → player → duration check → decode →
// analysis → activation → play, publishing every step to the store.
import { type AppError, appError, isAppError } from '../../shared/errors.ts';
import { MAX_DURATION_S } from '../../shared/limits.ts';
import type { runAnalysis } from '../analysis/runAnalysis.ts';
import { ANALYSIS_RATE } from '../analysis/types.ts';
import { type loadSource, validateAudioFile } from '../audio/sources.ts';
import type { DecodedAudio, LoadStep, Player, TrackSource } from '../audio/types.ts';
import type { Store } from '../core/types.ts';
import type { FeatureTrack } from '../features/sampler.ts';
import { notifyError } from './toasts.ts';
import { type AppState, NO_LOAD, OVERVIEW_POINTS, type Session } from './types.ts';

export interface SessionDeps {
  store: Store<AppState>;
  player: Player;
  loadSource: typeof loadSource;
  decode(bytes: ArrayBuffer): Promise<DecodedAudio>;
  analyze: typeof runAnalysis;
  /** A track takes over the visuals; null = the demo takes over (sampler, timeline, heard clock). */
  activate(track: FeatureTrack | null): void;
  /** Wall clock in ms, for the decode and analysis timings only. */
  now(): number;
}

/** Throws TOO_LONG_OR_LIVE past MAX_DURATION_S; `!(<=)` also refuses Infinity (a live stream). */
function checkDuration(seconds: number): void {
  if (!(seconds <= MAX_DURATION_S)) throw appError('TOO_LONG_OR_LIVE', `${seconds} s`);
}

/**
 * Max-downsamples `curve` to `points` values: each point keeps the loudest frame it covers, so
 * short peaks survive. A curve shorter than `points` is stretched (each point reads one frame).
 */
export function overviewOf(curve: Float32Array, points = OVERVIEW_POINTS): Float32Array {
  const out = new Float32Array(points);
  const n = curve.length;
  if (n === 0) return out;
  for (let p = 0; p < points; p++) {
    const start = Math.floor((p * n) / points);
    const end = Math.max(start + 1, Math.floor(((p + 1) * n) / points));
    let max = curve[start] as number;
    for (let i = start + 1; i < end; i++) max = Math.max(max, curve[i] as number);
    out[p] = max;
  }
  return out;
}

export function createSession(deps: SessionDeps): Session {
  const { store, player } = deps;
  /** The running load's controller; null once it has finished, failed or been cancelled. */
  let controller: AbortController | null = null;
  let lastSource: TrackSource | null = null;
  let activated = false;
  /** LoadState.id of the latest load. */
  let lastLoadId = 0;

  function showDemo(): void {
    if (!activated) return;
    activated = false;
    deps.activate(null);
  }

  /** The steps of one load. `isCurrent` is checked after every await: a stale run stops silently. */
  async function run(
    source: TrackSource,
    id: number,
    signal: AbortSignal,
    isCurrent: () => boolean,
  ): Promise<void> {
    const setLoad = (step: LoadStep, progress: number): void => {
      if (isCurrent()) store.set({ load: { id, kind: source.kind, step, progress } });
    };

    const audio = await deps.loadSource(source, signal, setLoad);
    if (!isCurrent()) return;
    store.set({ track: audio.info });

    await player.load(audio, signal);
    if (!isCurrent()) return;
    // Checked before decoding: a 3-hour file must not be decoded just to be refused. A file
    // without a duration header (MediaRecorder WebM) reports Infinity: its decoded length decides.
    const headerless = source.kind === 'file' && player.duration === Number.POSITIVE_INFINITY;
    if (!headerless) {
      checkDuration(player.duration);
      store.set({ track: { ...audio.info, duration: player.duration } });
    }

    setLoad('decoding', 0);
    const decodeStart = deps.now();
    const decoded = await deps.decode(audio.bytes);
    if (!isCurrent()) return;
    const decodeMs = deps.now() - decodeStart;
    if (headerless) {
      checkDuration(decoded.duration);
      store.set({ track: { ...audio.info, duration: decoded.duration } });
    }

    setLoad('analyzing', 0);
    const analysisStart = deps.now();
    const { timeline, mono } = await deps.analyze(decoded, signal, (ratio) =>
      setLoad('analyzing', ratio),
    );
    if (!isCurrent()) return;
    const analysisMs = deps.now() - analysisStart;

    // A t= link starts there; seeked before activation so the visuals never show 0 first.
    const start = source.kind === 'youtube' ? Math.min(source.start ?? 0, player.duration) : 0;
    if (start > 0) player.seek(start);

    deps.activate({ timeline, mono, sampleRate: ANALYSIS_RATE });
    activated = true;
    store.set({
      status: 'ready',
      load: NO_LOAD,
      position: start,
      analysis: {
        bpm: timeline.beats.bpm,
        beatConfidence: timeline.beats.confidence,
        overview: overviewOf(timeline.curves.energy),
        decodeMs,
        analysisMs,
      },
    });

    const started = await player.play();
    if (!isCurrent()) return;
    // `playing` follows the player's events (playerSync); only the autoplay verdict is ours.
    store.set({ autoplayBlocked: !started });
  }

  function fail(error: unknown): void {
    const appErr: AppError = isAppError(error) ? error : appError('UNKNOWN', String(error));
    player.unload();
    showDemo();
    store.set({ status: 'error', error: appErr, load: NO_LOAD, analysis: null });
  }

  async function load(source: TrackSource): Promise<void> {
    // Checked before anything stops: a stray drop must not cost the track playing or loading.
    const invalid = source.kind === 'file' ? validateAudioFile(source.file) : null;
    if (invalid) {
      const { status } = store.get();
      if (status === 'ready' || status === 'loading') notifyError(store, invalid.code);
      else fail(invalid);
      return;
    }
    const id = ++lastLoadId;
    controller?.abort();
    const own = new AbortController();
    controller = own;
    lastSource = source;
    player.unload();
    showDemo();
    store.set({
      status: 'loading',
      load: {
        id,
        kind: source.kind,
        step: source.kind === 'file' ? 'decoding' : 'fetching',
        progress: 0,
      },
      error: null,
      track: null,
      analysis: null,
      autoplayBlocked: false,
      position: 0,
      // The demo keeps animating behind the loading card.
      playing: true,
    });
    const isCurrent = (): boolean => controller === own && !own.signal.aborted;
    try {
      await run(source, id, own.signal, isCurrent);
    } catch (error) {
      // Aborted (CANCELLED) by a cancel or a newer load, which already owns the store: stay quiet.
      if (isCurrent()) fail(error);
    } finally {
      if (controller === own) controller = null;
    }
  }

  return {
    load,

    cancel(): void {
      if (!controller) return;
      controller.abort();
      controller = null;
      player.unload();
      showDemo();
      store.set({ status: 'idle', load: NO_LOAD, error: null, track: null, analysis: null });
    },

    retry(): void {
      if (lastSource) void load(lastSource);
    },
  };
}
