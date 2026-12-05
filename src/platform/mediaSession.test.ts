import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_SCHEMA } from '../app/settings.ts';
import { initialState } from '../app/state.ts';
import type { AppState } from '../app/types.ts';
import type { TrackInfo } from '../audio/types.ts';
import { createStore } from '../core/store.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import {
  createMediaSession,
  metadataInit,
  playbackState,
  positionState,
  SEEK_STEP_S,
} from './mediaSession.ts';

const TRACK: TrackInfo = {
  key: 'yt:dQw4w9WgXcQ',
  videoId: null,
  title: 'Song',
  artist: 'Artist',
  duration: 200,
  thumbnailUrl: null,
};

type Facts = Pick<AppState, 'status' | 'playing' | 'position' | 'track'>;
const facts = (patch: Partial<Facts> = {}): Facts => ({
  status: 'ready',
  playing: true,
  position: 50,
  track: TRACK,
  ...patch,
});

describe('metadataInit', () => {
  it('maps the track, with the artwork once loaded', () => {
    expect(metadataInit(TRACK, null)).toEqual({ title: 'Song', artist: 'Artist', artwork: [] });
    expect(metadataInit({ ...TRACK, artist: null }, 'blob:x')).toEqual({
      title: 'Song',
      artist: '',
      artwork: [{ src: 'blob:x' }],
    });
  });
});

describe('playbackState', () => {
  it('follows `playing` while a track is ready, none otherwise', () => {
    expect(playbackState(facts())).toBe('playing');
    expect(playbackState(facts({ playing: false }))).toBe('paused');
    expect(playbackState(facts({ status: 'loading' }))).toBe('none');
    expect(playbackState(facts({ status: 'idle', track: null }))).toBe('none');
  });
});

describe('positionState', () => {
  it('gives the position and duration of a ready track', () => {
    expect(positionState(facts())).toEqual({ duration: 200, position: 50, playbackRate: 1 });
  });

  it('clamps the position into the duration', () => {
    expect(positionState(facts({ position: 250 }))?.position).toBe(200);
    expect(positionState(facts({ position: -1 }))?.position).toBe(0);
  });

  it('is null without a valid duration or position, or outside ready', () => {
    expect(positionState(facts({ status: 'loading' }))).toBeNull();
    expect(positionState(facts({ track: null }))).toBeNull();
    expect(positionState(facts({ track: { ...TRACK, duration: 0 } }))).toBeNull();
    expect(positionState(facts({ track: { ...TRACK, duration: Number.NaN } }))).toBeNull();
    expect(
      positionState(facts({ track: { ...TRACK, duration: Number.POSITIVE_INFINITY } })),
    ).toBeNull();
    expect(positionState(facts({ position: Number.NaN }))).toBeNull();
  });
});

describe('createMediaSession', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Lets promise handlers run. */
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  function setup() {
    const handlers = new Map<string, MediaSessionActionHandler | null>();
    const session = {
      metadata: null as unknown,
      playbackState: 'none',
      setPositionState: vi.fn(),
      setActionHandler: (action: string, handler: MediaSessionActionHandler | null) => {
        handlers.set(action, handler);
      },
    };
    vi.stubGlobal('navigator', { mediaSession: session });
    vi.stubGlobal(
      'MediaMetadata',
      class {
        init: MediaMetadataInit;
        constructor(init: MediaMetadataInit) {
          this.init = init;
        }
      },
    );
    const store = createStore(
      initialState({
        settings: defaultValues(SETTINGS_SCHEMA),
        preset: sanitizePreset({ name: 'test' }),
        presetOriginId: null,
      }),
    );
    const actions = { togglePlay: vi.fn(), seek: vi.fn(), seekBy: vi.fn() };
    const dispose = createMediaSession({ store, actions });
    const call = (action: string, details: Partial<MediaSessionActionDetails> = {}): void =>
      handlers.get(action)?.({ action, ...details } as MediaSessionActionDetails);
    return { session, handlers, store, actions, dispose, call };
  }

  it('publishes the track, its playback state and position', () => {
    const { session, store } = setup();
    store.set({ status: 'loading', track: TRACK });
    expect(session.metadata).toEqual({ init: metadataInit(TRACK, null) });
    expect(session.playbackState).toBe('none');
    store.set({ status: 'ready', playing: false, position: 0 });
    expect(session.playbackState).toBe('paused');
    store.set({ position: 12 });
    expect(session.setPositionState).toHaveBeenLastCalledWith({
      duration: 200,
      position: 12,
      playbackRate: 1,
    });
    store.set({ status: 'idle', track: null });
    expect(session.metadata).toBeNull();
    expect(session.setPositionState).toHaveBeenLastCalledWith();
  });

  it('hands the thumbnail over as a blob: URL, revoked when the track changes', async () => {
    const { session, store } = setup();
    const fetch = vi.fn(async () => new Response(new Blob(['img'], { type: 'image/webp' })));
    vi.stubGlobal('fetch', fetch);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const withThumb = { ...TRACK, thumbnailUrl: '/api/tracks/dQw4w9WgXcQ/thumbnail' };
    store.set({ status: 'loading', track: withThumb });
    expect(fetch).toHaveBeenCalledWith(withThumb.thumbnailUrl, expect.anything());
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    expect(session.metadata).toEqual({ init: metadataInit(withThumb, 'blob:thumb') });
    store.set({ track: { ...TRACK, key: 'file:a.mp3:1' } });
    expect(revoke).toHaveBeenCalledWith('blob:thumb');
    expect(session.metadata).toEqual({ init: metadataInit(TRACK, null) });
  });

  it('toggles play/pause only when the state differs', () => {
    const { store, actions, call } = setup();
    store.set({ status: 'ready', track: TRACK, playing: true });
    call('play');
    expect(actions.togglePlay).not.toHaveBeenCalled();
    call('pause');
    expect(actions.togglePlay).toHaveBeenCalledTimes(1);
    store.set({ playing: false });
    call('pause');
    call('play');
    expect(actions.togglePlay).toHaveBeenCalledTimes(2);
  });

  it('routes seeks to the actions', () => {
    const { actions, call } = setup();
    call('seekto', { seekTime: 42 });
    call('seekbackward');
    call('seekforward', { seekOffset: 5 });
    expect(actions.seek).toHaveBeenCalledWith(42);
    expect(actions.seekBy.mock.calls).toEqual([[-SEEK_STEP_S], [5]]);
  });

  it('clears everything on dispose', () => {
    const { session, handlers, store, dispose } = setup();
    store.set({ status: 'ready', track: TRACK });
    dispose();
    expect(session.metadata).toBeNull();
    expect(session.playbackState).toBe('none');
    expect([...handlers.values()].every((handler) => handler === null)).toBe(true);
    store.set({ track: { ...TRACK, key: 'yt:other' } });
    expect(session.metadata).toBeNull();
  });
});
