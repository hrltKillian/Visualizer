import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HealthResponse, LoadTrackEvent, TrackMeta } from '../../shared/api.ts';
import { appError } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import {
  createLineSplitter,
  deleteTrack,
  fetchAudio,
  getHealth,
  type LoadTrackUpdate,
  listTracks,
  loadTrack,
} from './apiClient.ts';

const ID = 'dQw4w9WgXcQ' as VideoId;

const META: TrackMeta = {
  id: ID,
  title: 'Song',
  artist: null,
  channel: 'Channel',
  duration: 213,
  audioMime: 'audio/webm',
  bytes: 4,
  hasThumbnail: true,
  addedAt: 1,
  lastPlayedAt: 2,
};

const HEALTH: HealthResponse = {
  ytdlp: { version: '2026.11.23' },
  jsRuntime: 'deno',
};

const encoder = new TextEncoder();

/**
 * A body sending `parts` one chunk each, then closing (or staying open with `open`). It errors
 * when `signal` aborts, as a real fetch body does.
 */
function stream(
  parts: readonly (string | Uint8Array)[],
  { signal, open = false }: { signal?: AbortSignal | null; open?: boolean } = {},
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(typeof part === 'string' ? encoder.encode(part) : part);
      }
      if (!open) controller.close();
      signal?.addEventListener('abort', () => controller.error(signal.reason));
    },
  });
}

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const ndjson = (events: readonly LoadTrackEvent[]): string =>
  events.map((event) => `${JSON.stringify(event)}\n`).join('');

/** Replaces fetch; the handler sees the URL and the init. */
function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => handler(url, init));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createLineSplitter', () => {
  it('joins lines cut across chunks and keeps the unfinished tail', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('{"a":1}\n{"b"')).toEqual(['{"a":1}']);
    expect(splitter.push(':2}\n\n{"c":')).toEqual(['{"b":2}']);
    expect(splitter.push('3}')).toEqual([]);
    expect(splitter.end()).toEqual(['{"c":3}']);
    expect(splitter.end()).toEqual([]);
  });

  it('accepts CRLF and skips blank lines', () => {
    const splitter = createLineSplitter();
    expect(splitter.push('one\r\n\r\n  \ntwo\n')).toEqual(['one', 'two']);
    expect(splitter.end()).toEqual([]);
  });
});

describe('getHealth / listTracks', () => {
  it('read the JSON of their route', async () => {
    const fetch = stubFetch((url) => json(url === '/api/health' ? HEALTH : [META]));
    await expect(getHealth()).resolves.toEqual(HEALTH);
    await expect(listTracks()).resolves.toEqual([META]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/health', '/api/tracks']);
  });

  it('reject with BACKEND_DOWN when no server answers', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(getHealth()).rejects.toEqual(
      appError('BACKEND_DOWN', 'TypeError: Failed to fetch'),
    );
  });

  it('reject with BACKEND_DOWN when something else answers (static server)', async () => {
    stubFetch(() => new Response('<!doctype html>', { status: 200 }));
    await expect(listTracks()).rejects.toMatchObject({ code: 'BACKEND_DOWN' });
    stubFetch(() => new Response('Not found', { status: 404 }));
    await expect(getHealth()).rejects.toEqual(appError('BACKEND_DOWN', 'HTTP 404'));
  });

  it("reject with the API's error body", async () => {
    stubFetch(() => json({ error: appError('FORBIDDEN') }, 403));
    await expect(getHealth()).rejects.toEqual(appError('FORBIDDEN'));
  });
});

describe('loadTrack', () => {
  const updates = (): { seen: LoadTrackUpdate[]; onEvent: (event: LoadTrackUpdate) => void } => {
    const seen: LoadTrackUpdate[] = [];
    return { seen, onEvent: (event) => seen.push(event) };
  };

  it('POSTs the id as JSON and reports the events read incrementally', async () => {
    const body = ndjson([
      { type: 'step', step: 'fetching' },
      { type: 'step', step: 'downloading' },
      { type: 'progress', ratio: 0.5 },
      { type: 'done', track: META, cached: false },
    ]);
    // Cut mid-line: rejoining is the splitter's job.
    const cut = [body.slice(0, 10), body.slice(10, 47), body.slice(47)];
    const fetch = stubFetch(() => new Response(stream(cut)));
    const { seen, onEvent } = updates();
    await expect(loadTrack(ID, new AbortController().signal, onEvent)).resolves.toEqual({
      track: META,
      cached: false,
    });
    expect(seen).toEqual([
      { type: 'step', step: 'fetching' },
      { type: 'step', step: 'downloading' },
      { type: 'progress', ratio: 0.5 },
    ]);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/tracks');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ID }),
    });
  });

  it('resolves on a final line without a newline (cache hit)', async () => {
    stubFetch(
      () => new Response(stream([JSON.stringify({ type: 'done', track: META, cached: true })])),
    );
    await expect(loadTrack(ID, new AbortController().signal, () => {})).resolves.toEqual({
      track: META,
      cached: true,
    });
  });

  it('decodes a UTF-8 character split across chunks', async () => {
    const bytes = encoder.encode(
      ndjson([{ type: 'done', track: { ...META, title: 'Café' }, cached: true }]),
    );
    const cut = bytes.indexOf(0xc3) + 1;
    stubFetch(() => new Response(stream([bytes.slice(0, cut), bytes.slice(cut)])));
    const { track } = await loadTrack(ID, new AbortController().signal, () => {});
    expect(track.title).toBe('Café');
  });

  it("resolves on 'done' without waiting for the stream to close", async () => {
    stubFetch(
      () =>
        new Response(
          stream([ndjson([{ type: 'done', track: META, cached: true }])], { open: true }),
        ),
    );
    await expect(loadTrack(ID, new AbortController().signal, () => {})).resolves.toMatchObject({
      cached: true,
    });
  });

  it("rejects with the 'error' event's AppError", async () => {
    const error = appError('VIDEO_PRIVATE', 'ERROR: [youtube] x: Private video');
    stubFetch(
      () =>
        new Response(
          stream([
            ndjson([
              { type: 'step', step: 'fetching' },
              { type: 'error', error },
            ]),
          ]),
        ),
    );
    await expect(loadTrack(ID, new AbortController().signal, () => {})).rejects.toEqual(error);
  });

  it('rejects with the error body of a non-2xx response', async () => {
    stubFetch(() => json({ error: appError('INVALID_URL') }, 400));
    await expect(loadTrack(ID, new AbortController().signal, () => {})).rejects.toEqual(
      appError('INVALID_URL'),
    );
  });

  it("rejects with BACKEND_DOWN when the stream ends without 'done'", async () => {
    stubFetch(() => new Response(stream([ndjson([{ type: 'step', step: 'fetching' }])])));
    await expect(loadTrack(ID, new AbortController().signal, () => {})).rejects.toMatchObject({
      code: 'BACKEND_DOWN',
    });
  });

  it('rejects with BACKEND_DOWN when no server answers', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(loadTrack(ID, new AbortController().signal, () => {})).rejects.toMatchObject({
      code: 'BACKEND_DOWN',
    });
  });

  it('rejects with CANCELLED when aborted mid-stream', async () => {
    const controller = new AbortController();
    stubFetch(
      (_, init) =>
        new Response(
          stream([ndjson([{ type: 'step', step: 'fetching' }])], {
            signal: init.signal,
            open: true,
          }),
        ),
    );
    const done = loadTrack(ID, controller.signal, () => controller.abort());
    await expect(done).rejects.toEqual(appError('CANCELLED'));
  });

  it('rejects with CANCELLED when aborted before the response', async () => {
    const controller = new AbortController();
    controller.abort();
    stubFetch(() => Promise.reject(new DOMException('aborted', 'AbortError')));
    await expect(loadTrack(ID, controller.signal, () => {})).rejects.toEqual(appError('CANCELLED'));
  });
});

describe('fetchAudio', () => {
  it('reads the bytes and reports progress from Content-Length', async () => {
    const fetch = stubFetch(
      () =>
        new Response(stream([new Uint8Array([1, 2]), new Uint8Array([3, 4])]), {
          headers: { 'Content-Length': '4' },
        }),
    );
    const ratios: number[] = [];
    const bytes = await fetchAudio(ID, new AbortController().signal, (ratio) => ratios.push(ratio));
    expect(Array.from(new Uint8Array(bytes))).toEqual([1, 2, 3, 4]);
    expect(ratios).toEqual([0.5, 1]);
    expect(fetch.mock.calls[0]?.[0]).toBe(`/api/tracks/${ID}/audio`);
  });

  it('reports no progress without Content-Length', async () => {
    stubFetch(() => new Response(stream([new Uint8Array([7])])));
    const onProgress = vi.fn();
    const bytes = await fetchAudio(ID, new AbortController().signal, onProgress);
    expect(bytes.byteLength).toBe(1);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('rejects with the error body (track evicted meanwhile)', async () => {
    stubFetch(() => json({ error: appError('NOT_FOUND') }, 404));
    await expect(fetchAudio(ID, new AbortController().signal)).rejects.toEqual(
      appError('NOT_FOUND'),
    );
  });

  it('rejects with CANCELLED when aborted mid-download', async () => {
    const controller = new AbortController();
    stubFetch(
      (_, init) =>
        new Response(stream([new Uint8Array(2)], { signal: init.signal, open: true }), {
          headers: { 'Content-Length': '8' },
        }),
    );
    await expect(fetchAudio(ID, controller.signal, () => controller.abort())).rejects.toEqual(
      appError('CANCELLED'),
    );
  });
});

describe('deleteTrack', () => {
  it('sends DELETE to the track route', async () => {
    const fetch = stubFetch(() => new Response(null, { status: 204 }));
    await expect(deleteTrack(ID)).resolves.toBeUndefined();
    expect(fetch.mock.calls[0]).toEqual([`/api/tracks/${ID}`, { method: 'DELETE' }]);
  });

  it('rejects with the error body', async () => {
    stubFetch(() => json({ error: appError('NOT_FOUND') }, 404));
    await expect(deleteTrack(ID)).rejects.toEqual(appError('NOT_FOUND'));
  });
});
