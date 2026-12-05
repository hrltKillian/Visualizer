import { describe, expect, it, vi } from 'vitest';
import { type AppError, appError, ERROR_TEXT } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import type { AnalysisResult } from '../analysis/runAnalysis.ts';
import { ANALYSIS_RATE } from '../analysis/types.ts';
import type {
  DecodedAudio,
  LoadedAudio,
  LoadProgress,
  Player,
  TrackSource,
} from '../audio/types.ts';
import { createStore } from '../core/store.ts';
import { createDemoTrack } from '../features/demoTimeline.ts';
import type { FeatureTrack } from '../features/sampler.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { createSession, overviewOf } from './session.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';
import { NO_LOAD, OVERVIEW_POINTS } from './types.ts';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise callback run. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const fileSource = (name = 'Song.mp3'): TrackSource => ({
  kind: 'file',
  file: new File([new Uint8Array(8)], name),
});

const loaded = (title = 'Song'): LoadedAudio => ({
  info: {
    key: `file:${title}`,
    videoId: null,
    title,
    artist: null,
    duration: 0,
    thumbnailUrl: null,
  },
  bytes: new ArrayBuffer(8),
  mime: 'audio/mpeg',
});

const decoded = (): DecodedAudio => ({
  sampleRate: ANALYSIS_RATE,
  mono: new Float32Array(4),
  duration: 180,
});

const analysed = (): AnalysisResult => {
  const demo = createDemoTrack(4);
  return { timeline: demo.timeline, mono: new Float32Array(4) };
};

function fakePlayer() {
  const player = {
    duration: 180,
    playResult: true,
    load: vi.fn(async (_audio: LoadedAudio, _signal?: AbortSignal) => {}),
    unload: vi.fn(),
    seek: vi.fn(),
    play: vi.fn(async () => player.playResult),
  };
  return player;
}

/** Every async dependency is a controllable promise, queued per call. */
function setup() {
  const store = createStore(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({ name: 'test' }),
      presetOriginId: null,
    }),
  );
  const player = fakePlayer();
  const sources: Deferred<LoadedAudio>[] = [];
  const decodes: Deferred<DecodedAudio>[] = [];
  const analyses: Deferred<AnalysisResult>[] = [];
  const progress: ((ratio: number) => void)[] = [];
  const activations: (FeatureTrack | null)[] = [];
  let clockMs = 0;
  const deps = {
    store,
    player: player as unknown as Player,
    loadSource: vi.fn((_source: TrackSource, _signal: AbortSignal, _onProgress: LoadProgress) => {
      const next = deferred<LoadedAudio>();
      sources.push(next);
      return next.promise;
    }),
    decode: vi.fn(() => {
      const next = deferred<DecodedAudio>();
      decodes.push(next);
      return next.promise;
    }),
    analyze: vi.fn((_: DecodedAudio, __: AbortSignal, onProgress: (ratio: number) => void) => {
      const next = deferred<AnalysisResult>();
      analyses.push(next);
      progress.push(onProgress);
      return next.promise;
    }),
    activate: (track: FeatureTrack | null) => {
      activations.push(track);
    },
    now: () => {
      clockMs += 100;
      return clockMs;
    },
  };
  const session = createSession(deps);
  return { store, player, deps, session, sources, decodes, analyses, progress, activations };
}

describe('createSession', () => {
  it('runs the steps in order and ends ready and playing', async () => {
    const t = setup();
    const steps: unknown[] = [];
    t.store.select(
      (s) => s.load,
      (load) => steps.push({ step: load.step, progress: load.progress }),
    );
    const done = t.session.load(fileSource());
    expect(t.store.get()).toMatchObject({
      status: 'loading',
      load: { id: 1, kind: 'file', step: 'decoding', progress: 0 },
      playing: true,
      error: null,
    });
    expect(t.player.unload).toHaveBeenCalled();

    t.sources[0]?.resolve(loaded('Song'));
    await flush();
    expect(t.store.get().track).toMatchObject({ title: 'Song', duration: 180 });
    expect(t.deps.decode).toHaveBeenCalledTimes(1);

    t.decodes[0]?.resolve(decoded());
    await flush();
    expect(t.store.get().load).toEqual({ id: 1, kind: 'file', step: 'analyzing', progress: 0 });
    t.progress[0]?.(0.5);
    expect(t.store.get().load.progress).toBe(0.5);

    const result = analysed();
    t.analyses[0]?.resolve(result);
    await done;

    const state = t.store.get();
    expect(t.activations).toEqual([
      { timeline: result.timeline, mono: result.mono, sampleRate: ANALYSIS_RATE },
    ]);
    expect(state.status).toBe('ready');
    expect(state.load).toEqual(NO_LOAD);
    expect(state.analysis).toMatchObject({
      bpm: result.timeline.beats.bpm,
      beatConfidence: result.timeline.beats.confidence,
      decodeMs: 100,
      analysisMs: 100,
    });
    expect(state.analysis?.overview).toHaveLength(OVERVIEW_POINTS);
    expect(state.playing).toBe(true);
    expect(state.autoplayBlocked).toBe(false);
    expect(steps).toEqual([
      { step: 'decoding', progress: 0 },
      // A file starts on 'decoding' and enters it again after the duration check.
      { step: 'decoding', progress: 0 },
      { step: 'analyzing', progress: 0 },
      { step: 'analyzing', progress: 0.5 },
      { step: null, progress: 0 },
    ]);
  });

  it('refuses a track over 20 minutes before decoding it', async () => {
    const t = setup();
    t.player.duration = 1201;
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await done;
    expect(t.deps.decode).not.toHaveBeenCalled();
    expect(t.store.get().status).toBe('error');
    expect(t.store.get().error?.code).toBe('TOO_LONG_OR_LIVE');
    expect(t.player.unload).toHaveBeenCalledTimes(2);
    expect(t.activations).toEqual([]);
  });

  it('refuses a live stream (infinite duration)', async () => {
    const t = setup();
    t.player.duration = Number.POSITIVE_INFINITY;
    const done = t.session.load({ kind: 'youtube', id: 'dQw4w9WgXcQ' as VideoId });
    t.sources[0]?.resolve(loaded());
    await done;
    expect(t.deps.decode).not.toHaveBeenCalled();
    expect(t.store.get().error?.code).toBe('TOO_LONG_OR_LIVE');
  });

  it('lets the decoded length decide for a file without a duration header', async () => {
    const t = setup();
    t.player.duration = Number.POSITIVE_INFINITY;
    const done = t.session.load(fileSource('Recording.webm'));
    t.sources[0]?.resolve(loaded('Recording'));
    await flush();
    t.decodes[0]?.resolve({ ...decoded(), duration: 20 });
    await flush();
    expect(t.store.get().track).toMatchObject({ title: 'Recording', duration: 20 });
    t.analyses[0]?.resolve(analysed());
    await done;
    expect(t.store.get().status).toBe('ready');
  });

  it('refuses a headerless file whose decoded length is over 20 minutes', async () => {
    const t = setup();
    t.player.duration = Number.POSITIVE_INFINITY;
    const done = t.session.load(fileSource('Recording.webm'));
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve({ ...decoded(), duration: 1201 });
    await done;
    expect(t.deps.analyze).not.toHaveBeenCalled();
    expect(t.store.get().error?.code).toBe('TOO_LONG_OR_LIVE');
  });

  it('cancel during decoding returns to idle and never activates', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    expect(t.deps.decode).toHaveBeenCalled();
    t.session.cancel();
    expect(t.store.get()).toMatchObject({
      status: 'idle',
      load: { kind: null, step: null, progress: 0 },
      track: null,
      analysis: null,
      error: null,
    });
    t.decodes[0]?.resolve(decoded());
    await done;
    expect(t.deps.analyze).not.toHaveBeenCalled();
    expect(t.activations).toEqual([]);
    expect(t.store.get().status).toBe('idle');
  });

  it('cancel aborts the signal given to the analysis', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    const signal = t.deps.analyze.mock.calls[0]?.[1] as AbortSignal;
    t.session.cancel();
    expect(signal.aborted).toBe(true);
    t.analyses[0]?.reject(appError('CANCELLED'));
    await done;
    expect(t.store.get().status).toBe('idle');
    expect(t.store.get().error).toBeNull();
  });

  it('cancel after activation brings the demo back', async () => {
    const t = setup();
    const play = deferred<boolean>();
    t.player.play.mockReturnValueOnce(play.promise);
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    t.analyses[0]?.resolve(analysed());
    await flush();
    t.session.cancel();
    expect(t.activations.at(-1)).toBeNull();
    play.resolve(true);
    await done;
    expect(t.store.get().status).toBe('idle');
  });

  it('cancel is a no-op without a running load', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    t.analyses[0]?.resolve(analysed());
    await done;
    t.session.cancel();
    expect(t.store.get().status).toBe('ready');
  });

  it('a newer load supersedes the first, whose late results are ignored', async () => {
    const t = setup();
    const first = t.session.load(fileSource('First.mp3'));
    t.sources[0]?.resolve(loaded('First'));
    await flush();
    const second = t.session.load(fileSource('Second.mp3'));
    expect(t.store.get().track).toBeNull();

    t.decodes[0]?.resolve(decoded());
    await first;
    expect(t.deps.analyze).not.toHaveBeenCalled();

    t.sources[1]?.resolve(loaded('Second'));
    await flush();
    t.decodes[1]?.resolve(decoded());
    await flush();
    t.analyses[0]?.resolve(analysed());
    await second;
    expect(t.store.get().status).toBe('ready');
    expect(t.store.get().track?.title).toBe('Second');
    expect(t.activations).toHaveLength(1);
  });

  it('a newer load during the analysis brings the demo back and drops the old analysis', async () => {
    const t = setup();
    const first = t.session.load(fileSource('First.mp3'));
    t.sources[0]?.resolve(loaded('First'));
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    const firstSignal = t.deps.analyze.mock.calls[0]?.[1] as AbortSignal;
    void t.session.load(fileSource('Second.mp3'));
    expect(firstSignal.aborted).toBe(true);
    t.analyses[0]?.resolve(analysed());
    t.progress[0]?.(0.9);
    await first;
    expect(t.activations).toEqual([]);
    expect(t.store.get()).toMatchObject({
      status: 'loading',
      load: { step: 'decoding', progress: 0 },
    });
  });

  it('shows the DECODE_FAILED card and keeps the demo when decoding fails', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.reject(appError('DECODE_FAILED', 'EncodingError'));
    await done;
    expect(t.store.get()).toMatchObject({
      status: 'error',
      error: { code: 'DECODE_FAILED', detail: 'EncodingError' },
      load: { kind: null, step: null, progress: 0 },
    });
    expect(t.player.unload).toHaveBeenCalledTimes(2);
    expect(t.activations).toEqual([]);
  });

  it('wraps a non-AppError into UNKNOWN', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.reject(new TypeError('boom'));
    await done;
    const error = t.store.get().error as AppError;
    expect(error.code).toBe('UNKNOWN');
    expect(error.detail).toContain('boom');
  });

  it('never rejects', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.reject('a string');
    await expect(done).resolves.toBeUndefined();
  });

  it('flags autoplayBlocked when the browser refuses to start', async () => {
    const t = setup();
    t.player.playResult = false;
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    t.analyses[0]?.resolve(analysed());
    await done;
    expect(t.store.get()).toMatchObject({ status: 'ready', autoplayBlocked: true });
  });

  it('leaves `playing` to the player events (a pause while play() settles wins)', async () => {
    const t = setup();
    const play = deferred<boolean>();
    t.player.play.mockReturnValueOnce(play.promise);
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    t.analyses[0]?.resolve(analysed());
    await flush();
    // playerSync mirrors the 'pause' event of a Space pressed before play() resolved.
    t.store.set({ playing: false });
    play.resolve(true);
    await done;
    expect(t.store.get()).toMatchObject({ playing: false, autoplayBlocked: false });
  });

  it('numbers each load, so a newer one restarts the loading timers', async () => {
    const t = setup();
    void t.session.load(fileSource('First.mp3'));
    expect(t.store.get().load.id).toBe(1);
    void t.session.load(fileSource('Second.mp3'));
    expect(t.store.get().load.id).toBe(2);
    t.sources[1]?.resolve(loaded('Second'));
    await flush();
    expect(t.store.get().load).toMatchObject({ id: 2, step: 'decoding' });
  });

  describe('an unsupported file', () => {
    const notAudio = (): TrackSource => ({
      kind: 'file',
      file: new File(['{}'], 'preset.json', { type: 'application/json' }),
    });

    it('raises a toast and keeps the ready track playing', async () => {
      const t = setup();
      const done = t.session.load(fileSource());
      t.sources[0]?.resolve(loaded());
      await flush();
      t.decodes[0]?.resolve(decoded());
      await flush();
      t.analyses[0]?.resolve(analysed());
      await done;
      t.player.unload.mockClear();

      await t.session.load(notAudio());
      expect(t.player.unload).not.toHaveBeenCalled();
      expect(t.activations).toHaveLength(1);
      expect(t.store.get()).toMatchObject({
        status: 'ready',
        error: null,
        track: { title: 'Song' },
      });
      expect(t.store.get().toasts.map((toast) => toast.title)).toEqual([
        ERROR_TEXT.UNSUPPORTED_FILE.title,
      ]);
    });

    it('raises a toast and lets a running load go on', async () => {
      const t = setup();
      const done = t.session.load(fileSource());
      await t.session.load(notAudio());
      expect(t.deps.loadSource).toHaveBeenCalledTimes(1);
      expect(t.store.get()).toMatchObject({ status: 'loading', load: { id: 1 } });
      expect(t.store.get().toasts).toHaveLength(1);
      t.sources[0]?.resolve(loaded());
      await flush();
      t.decodes[0]?.resolve(decoded());
      await flush();
      t.analyses[0]?.resolve(analysed());
      await done;
      expect(t.store.get().status).toBe('ready');
    });

    it('shows the error card from the landing screen', async () => {
      const t = setup();
      await t.session.load(notAudio());
      expect(t.deps.loadSource).not.toHaveBeenCalled();
      expect(t.store.get().toasts).toEqual([]);
      expect(t.store.get()).toMatchObject({ status: 'error', error: { code: 'UNSUPPORTED_FILE' } });
    });
  });

  it('retry reloads the last source', async () => {
    const t = setup();
    const source = fileSource();
    const done = t.session.load(source);
    t.sources[0]?.reject(appError('UNSUPPORTED_FILE'));
    await done;
    expect(t.store.get().status).toBe('error');
    t.session.retry();
    expect(t.deps.loadSource).toHaveBeenCalledTimes(2);
    expect(t.deps.loadSource.mock.calls[1]?.[0]).toBe(source);
    expect(t.store.get()).toMatchObject({ status: 'loading', error: null });
  });

  it('retry does nothing before any load', () => {
    const t = setup();
    t.session.retry();
    expect(t.deps.loadSource).not.toHaveBeenCalled();
  });

  describe('a YouTube link with a start time', () => {
    const youtube = (start?: number): TrackSource =>
      start === undefined
        ? { kind: 'youtube', id: 'dQw4w9WgXcQ' as VideoId }
        : { kind: 'youtube', id: 'dQw4w9WgXcQ' as VideoId, start };

    /** Loads `source` to the end; returns the call order of seek and play. */
    async function loadToEnd(t: ReturnType<typeof setup>, source: TrackSource): Promise<string[]> {
      const order: string[] = [];
      t.player.seek.mockImplementation(() => order.push('seek'));
      t.player.play.mockImplementation(async () => {
        order.push('play');
        return true;
      });
      const done = t.session.load(source);
      t.sources[0]?.resolve(loaded());
      await flush();
      t.decodes[0]?.resolve(decoded());
      await flush();
      t.analyses[0]?.resolve(analysed());
      await done;
      return order;
    }

    it('seeks there before playing', async () => {
      const t = setup();
      expect(await loadToEnd(t, youtube(42))).toEqual(['seek', 'play']);
      expect(t.player.seek).toHaveBeenCalledWith(42);
      expect(t.store.get()).toMatchObject({ status: 'ready', position: 42 });
    });

    it('clamps the start to the duration', async () => {
      const t = setup();
      await loadToEnd(t, youtube(500));
      expect(t.player.seek).toHaveBeenCalledWith(180);
      expect(t.store.get().position).toBe(180);
    });

    it('does not seek without a start', async () => {
      const t = setup();
      expect(await loadToEnd(t, youtube())).toEqual(['play']);
      expect(t.store.get().position).toBe(0);
    });
  });

  it('a new load after a ready track brings the demo back first', async () => {
    const t = setup();
    const done = t.session.load(fileSource());
    t.sources[0]?.resolve(loaded());
    await flush();
    t.decodes[0]?.resolve(decoded());
    await flush();
    t.analyses[0]?.resolve(analysed());
    await done;
    void t.session.load(fileSource('Next.mp3'));
    expect(t.activations.at(-1)).toBeNull();
    expect(t.store.get().analysis).toBeNull();
  });
});

describe('overviewOf', () => {
  it('has OVERVIEW_POINTS values by default', () => {
    expect(overviewOf(new Float32Array(10_000))).toHaveLength(OVERVIEW_POINTS);
  });

  it('keeps the maximum of each span, so short peaks survive', () => {
    const curve = new Float32Array(16);
    curve[5] = 0.75;
    curve[14] = 0.25;
    expect(Array.from(overviewOf(curve, 4))).toEqual([0, 0.75, 0, 0.25]);
  });

  it('stretches a curve shorter than the overview', () => {
    expect(Array.from(overviewOf(Float32Array.from([0.25, 0.5]), 4))).toEqual([
      0.25, 0.25, 0.5, 0.5,
    ]);
  });

  it('gives zeros for an empty curve', () => {
    expect(Array.from(overviewOf(new Float32Array(0), 3))).toEqual([0, 0, 0]);
  });
});
