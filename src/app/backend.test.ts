import { describe, expect, it, vi } from 'vitest';
import type { HealthResponse, TrackMeta } from '../../shared/api.ts';
import { appError, ERROR_TEXT } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import { createStore } from '../core/store.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { createBackend } from './backend.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';
import { type LoadState, NO_LOAD } from './types.ts';

const ID = 'dQw4w9WgXcQ' as VideoId;

const health = (day: number): HealthResponse => ({
  ytdlp: { version: `2026.11.${day}` },
  jsRuntime: 'deno',
});

const meta = (title: string): TrackMeta => ({
  id: ID,
  title,
  artist: null,
  channel: null,
  duration: 200,
  audioMime: 'audio/webm',
  bytes: 10,
  hasThumbnail: false,
  addedAt: 1,
  lastPlayedAt: 2,
});

const loading = (kind: LoadState['kind']): LoadState => ({ ...NO_LOAD, id: 1, kind });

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

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const store = createStore(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({ name: 'test' }),
      presetOriginId: null,
    }),
  );
  const api = {
    getHealth: vi.fn(async () => health(1)),
    listTracks: vi.fn(async () => [meta('One')]),
    deleteTrack: vi.fn(async (_id: VideoId) => {}),
  };
  const backend = createBackend({ store, api });
  return { store, api, backend };
}

describe('createBackend', () => {
  it('refresh writes the health and the history', async () => {
    const { store, backend } = setup();
    expect(store.get().backend).toEqual({ status: 'unknown' });
    await backend.refresh();
    expect(store.get().backend).toEqual({ status: 'up', health: health(1) });
    expect(store.get().history).toEqual([meta('One')]);
  });

  it('marks the API down and keeps the previous history when it does not answer', async () => {
    const { store, api, backend } = setup();
    await backend.refresh();
    api.getHealth.mockRejectedValueOnce(appError('BACKEND_DOWN'));
    api.listTracks.mockRejectedValueOnce(appError('BACKEND_DOWN'));
    await backend.refresh();
    expect(store.get().backend).toEqual({ status: 'down', code: 'BACKEND_DOWN' });
    expect(store.get().history).toEqual([meta('One')]);
  });

  it('lets the latest refresh win over an older one settling later', async () => {
    const { store, api, backend } = setup();
    const slowHealth = deferred<HealthResponse>();
    api.getHealth.mockReturnValueOnce(slowHealth.promise);
    api.listTracks.mockResolvedValueOnce([meta('Old')]);
    const older = backend.refresh();
    api.listTracks.mockResolvedValueOnce([meta('New')]);
    api.getHealth.mockResolvedValueOnce(health(2));
    await backend.refresh();
    slowHealth.resolve(health(1));
    await older;
    expect(store.get().backend).toEqual({ status: 'up', health: health(2) });
    expect(store.get().history).toEqual([meta('New')]);
  });

  it('refreshes once when a YouTube load ends, however it ends', async () => {
    const { store, api } = setup();
    store.set({ status: 'loading', load: loading('youtube') });
    expect(api.getHealth).not.toHaveBeenCalled();
    store.set({ status: 'ready', load: NO_LOAD });
    store.set({ position: 12 });
    await flush();
    expect(api.getHealth).toHaveBeenCalledTimes(1);
    expect(store.get().history).toEqual([meta('One')]);

    // Cancelled during analysis, or failed after the download: the track may be cached all the same.
    store.set({ status: 'loading', load: loading('youtube') });
    store.set({ status: 'idle', load: NO_LOAD });
    store.set({ status: 'loading', load: loading('youtube') });
    store.set({ status: 'error', load: NO_LOAD });
    expect(api.getHealth).toHaveBeenCalledTimes(3);
  });

  it('does not refresh for a file', () => {
    const { store, api } = setup();
    store.set({ status: 'loading', load: loading('file') });
    store.set({ status: 'ready', load: NO_LOAD });
    expect(api.getHealth).not.toHaveBeenCalled();
  });

  it('carries the error a running API answered with, rather than "unreachable"', async () => {
    const { store, api, backend } = setup();
    api.getHealth.mockRejectedValueOnce(appError('FORBIDDEN'));
    await backend.refresh();
    expect(store.get().backend).toEqual({ status: 'down', code: 'FORBIDDEN' });
    api.getHealth.mockRejectedValueOnce(new Error('boom'));
    await backend.refresh();
    expect(store.get().backend).toEqual({ status: 'down', code: 'BACKEND_DOWN' });
  });

  it('deleteTrack drops the card at once, before the (slow) refresh lands', async () => {
    const { store, api, backend } = setup();
    store.set({ history: [meta('One')] });
    const slowHealth = deferred<HealthResponse>();
    api.getHealth.mockReturnValueOnce(slowHealth.promise);
    api.listTracks.mockResolvedValueOnce([]);
    const deleting = backend.deleteTrack(ID);
    await flush();
    expect(api.deleteTrack).toHaveBeenCalledWith(ID);
    expect(store.get().history).toEqual([]);
    slowHealth.resolve(health(1));
    await deleting;
    expect(store.get().history).toEqual([]);
    expect(store.get().toasts).toEqual([]);
  });

  it('deleteTrack raises a toast on failure and still refreshes', async () => {
    const { store, api, backend } = setup();
    api.deleteTrack.mockRejectedValueOnce(appError('NETWORK'));
    await expect(backend.deleteTrack(ID)).resolves.toBeUndefined();
    expect(store.get().toasts.map((toast) => toast.title)).toEqual([ERROR_TEXT.NETWORK.title]);
    expect(api.listTracks).toHaveBeenCalledTimes(1);
  });

  it('deleteTrack takes NOT_FOUND as done (a double click), with no toast', async () => {
    const { store, api, backend } = setup();
    api.deleteTrack.mockRejectedValueOnce(appError('NOT_FOUND'));
    await backend.deleteTrack(ID);
    expect(store.get().toasts).toEqual([]);
    expect(api.listTracks).toHaveBeenCalledTimes(1);
  });

  it('dispose stops the automatic refresh and drops a refresh in flight', async () => {
    const { store, api, backend } = setup();
    const pending = backend.refresh();
    backend.dispose();
    await pending;
    expect(store.get().backend).toEqual({ status: 'unknown' });
    store.set({ status: 'loading', load: loading('youtube') });
    store.set({ status: 'ready', load: NO_LOAD });
    expect(api.getHealth).toHaveBeenCalledTimes(1);
  });
});
