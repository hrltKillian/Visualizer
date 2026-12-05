// The OS media controls (media keys, Control Center, lock screen): metadata, playback state and
// position flow from the store; play, pause and seeks flow back through the actions.
import type { Actions, AppState } from '../app/types.ts';
import type { TrackInfo } from '../audio/types.ts';
import { clamp } from '../core/math.ts';
import type { Store } from '../core/types.ts';

/** Skip of the seek backward/forward controls when the OS gives no offset, in seconds. */
export const SEEK_STEP_S = 10;

export interface MediaSessionDeps {
  store: Store<AppState>;
  actions: Pick<Actions, 'togglePlay' | 'seek' | 'seekBy'>;
}

type PlaybackFacts = Pick<AppState, 'status' | 'playing' | 'position' | 'track'>;

/** MediaMetadata's fields for `track`; `artworkUrl` is a blob: URL of its thumbnail, if loaded. */
export function metadataInit(track: TrackInfo, artworkUrl: string | null): MediaMetadataInit {
  return {
    title: track.title,
    artist: track.artist ?? '',
    artwork: artworkUrl ? [{ src: artworkUrl }] : [],
  };
}

/** 'none' until a track is ready: the demo is not media the OS should offer to control. */
export function playbackState(state: PlaybackFacts): MediaSessionPlaybackState {
  if (state.status !== 'ready') return 'none';
  return state.playing ? 'playing' : 'paused';
}

/** setPositionState's argument, or null when there is no valid one (setPositionState throws). */
export function positionState(state: PlaybackFacts): MediaPositionState | null {
  const duration = state.track?.duration ?? 0;
  if (state.status !== 'ready' || !(duration > 0) || !Number.isFinite(duration)) return null;
  if (!Number.isFinite(state.position)) return null;
  return { duration, position: clamp(state.position, 0, duration), playbackRate: 1 };
}

/** Returns the dispose function; a no-op where the Media Session API is missing. */
export function createMediaSession({ store, actions }: MediaSessionDeps): () => void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return () => {};
  const session = navigator.mediaSession;
  let artworkUrl: string | null = null;
  let artworkLoad: AbortController | null = null;

  function releaseArtwork(): void {
    artworkLoad?.abort();
    artworkLoad = null;
    if (artworkUrl) URL.revokeObjectURL(artworkUrl);
    artworkUrl = null;
  }

  function showTrack(track: TrackInfo | null): void {
    releaseArtwork();
    session.metadata = track ? new MediaMetadata(metadataInit(track, null)) : null;
    if (!track?.thumbnailUrl) return;
    const load = new AbortController();
    artworkLoad = load;
    // Fetched by the page and handed over as a blob: URL, because the browser's own artwork
    // request carries no Origin / Sec-Fetch-Site, which the server guard may refuse.
    fetch(track.thumbnailUrl, { signal: load.signal })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob || load.signal.aborted) return;
        artworkUrl = URL.createObjectURL(blob);
        session.metadata = new MediaMetadata(metadataInit(track, artworkUrl));
      })
      // No artwork (aborted, evicted, server gone): the text-only metadata stays.
      .catch(() => {});
  }

  function syncPosition(): void {
    const position = positionState(store.get());
    if (position) session.setPositionState(position);
    else session.setPositionState();
  }

  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    // Media keys may send play while playing (or pause while paused): toggle only on a change.
    [
      'play',
      () => {
        if (!store.get().playing) actions.togglePlay();
      },
    ],
    [
      'pause',
      () => {
        if (store.get().playing) actions.togglePlay();
      },
    ],
    [
      'seekto',
      ({ seekTime }) => {
        if (seekTime !== undefined) actions.seek(seekTime);
      },
    ],
    ['seekbackward', ({ seekOffset }) => actions.seekBy(-(seekOffset ?? SEEK_STEP_S))],
    ['seekforward', ({ seekOffset }) => actions.seekBy(seekOffset ?? SEEK_STEP_S)],
  ];
  const setHandlers = (on: boolean): void => {
    for (const [action, handler] of handlers) {
      // Browsers throw on actions they do not support.
      try {
        session.setActionHandler(action, on ? handler : null);
      } catch {}
    }
  };

  const disposers = [
    store.select(
      (state) => state.track?.key ?? null,
      () => showTrack(store.get().track),
    ),
    store.select(playbackState, (state) => {
      session.playbackState = state;
    }),
    store.select((state) => state.status, syncPosition),
    store.select((state) => state.position, syncPosition),
  ];
  setHandlers(true);
  showTrack(store.get().track);
  session.playbackState = playbackState(store.get());

  return () => {
    for (const dispose of disposers) dispose();
    setHandlers(false);
    releaseArtwork();
    session.metadata = null;
    session.playbackState = 'none';
    session.setPositionState();
  };
}
