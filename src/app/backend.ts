// The local API as the app sees it: health and history written into the store, re-read on demand
// and after each YouTube load ends, however it ends (the Recent row follows).
import { isAppError } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import type * as apiClient from '../audio/apiClient.ts';
import type { Store } from '../core/types.ts';
import { notifyError } from './toasts.ts';
import type { AppState } from './types.ts';

export interface BackendDeps {
  store: Store<AppState>;
  api: Pick<typeof apiClient, 'getHealth' | 'listTracks' | 'deleteTrack'>;
}

export interface Backend {
  /** Writes state.backend and state.history. Never rejects; the latest call wins. */
  refresh(): Promise<void>;
  /** Removes a cached track then refreshes; a failure raises a toast. Never rejects. */
  deleteTrack(id: VideoId): Promise<void>;
  dispose(): void;
}

/** True while a YouTube load runs: its falling edge (ready, error or cancel) may have cached a track. */
const loadingYouTube = (state: Readonly<AppState>): boolean =>
  state.status === 'loading' && state.load.kind === 'youtube';

export function createBackend({ store, api }: BackendDeps): Backend {
  /** Numbers the refreshes: an older one settling late never overwrites a newer one. */
  let latest = 0;
  let disposed = false;

  async function refresh(): Promise<void> {
    const run = ++latest;
    const [health, history] = await Promise.allSettled([api.getHealth(), api.listTracks()]);
    if (disposed || run !== latest) return;
    store.set({
      backend:
        health.status === 'fulfilled'
          ? { status: 'up', health: health.value }
          : // A running API's own error says more than "unreachable" (apiClient maps no answer to BACKEND_DOWN).
            {
              status: 'down',
              code: isAppError(health.reason) ? health.reason.code : 'BACKEND_DOWN',
            },
      // A failed list keeps the last known history rather than blanking the Recent row.
      ...(history.status === 'fulfilled' ? { history: history.value } : {}),
    });
  }

  const unsubscribe = store.select(loadingYouTube, (loading) => {
    if (!loading) void refresh();
  });

  return {
    refresh,

    async deleteTrack(id) {
      try {
        await api.deleteTrack(id);
        // At once, not after the refresh (whose health probe may take a while): a second click on
        // the card must not reach a track that is gone.
        if (!disposed)
          store.set({ history: store.get().history.filter((track) => track.id !== id) });
      } catch (error) {
        // NOT_FOUND: already gone (a double click), which is what was asked.
        const code = isAppError(error) ? error.code : 'UNKNOWN';
        if (!disposed && code !== 'NOT_FOUND') notifyError(store, code);
      }
      // Even after a failure: the history shown may be stale.
      await refresh();
    },

    dispose() {
      disposed = true;
      unsubscribe();
    },
  };
}
