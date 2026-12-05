// Typed calls to the local yt-dlp API (server/, routes in shared/api.ts). Every failure rejects with
// an AppError: CANCELLED on abort, BACKEND_DOWN when no API answers (or something else answers).
import {
  type HealthResponse,
  type LoadTrackEvent,
  type LoadTrackRequest,
  ROUTES,
  type TrackMeta,
} from '../../shared/api.ts';
import { type AppError, appError, isAppError } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';

/** The events of a running load; the terminal ones ('done', 'error') settle the promise instead. */
export type LoadTrackUpdate = Exclude<LoadTrackEvent, { type: 'done' | 'error' }>;

export interface LoadedTrack {
  track: TrackMeta;
  cached: boolean;
}

export interface LineSplitter {
  /** The lines completed by `text`; an unfinished last line waits for the next chunk. */
  push(text: string): string[];
  /** The last line when the stream ended without a newline. */
  end(): string[];
}

/** Splits streamed text into trimmed lines (CRLF included), skipping blank ones. */
export function createLineSplitter(): LineSplitter {
  let pending = '';
  const complete = (lines: string[]): string[] =>
    lines.map((line) => line.trim()).filter((line) => line !== '');
  return {
    push(text) {
      const lines = (pending + text).split('\n');
      pending = lines.pop() ?? '';
      return complete(lines);
    },
    end() {
      const last = pending;
      pending = '';
      return complete([last]);
    },
  };
}

/** An abort wins over whatever it made fetch throw; anything not from the API means no API. */
function failure(error: unknown, signal: AbortSignal | undefined): AppError {
  if (signal?.aborted) return appError('CANCELLED');
  if (isAppError(error)) return error;
  return appError('BACKEND_DOWN', String(error));
}

/** Runs `task`, rejecting with an AppError whatever it throws. */
async function settle<T>(signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    throw failure(error, signal);
  }
}

/** The 2xx response; any other status rejects with its ApiErrorBody's error. */
async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, init);
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => null);
  const error = (body as { error?: unknown } | null)?.error;
  // A 404 page from a static server (no API behind it) carries no AppError.
  throw isAppError(error) ? error : appError('BACKEND_DOWN', `HTTP ${response.status}`);
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  // A static server's HTML fallback fails to parse: BACKEND_DOWN.
  return settle(signal, async () => (await request(url, { signal })).json() as Promise<T>);
}

/** The body's chunks; leaving the loop early cancels the rest of the download. */
async function* chunks(response: Response): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  if (!response.body) throw appError('BACKEND_DOWN', 'Empty response body');
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    // Harmless once the stream is done; rejects (ignored) when it errored.
    reader.cancel().catch(() => {});
  }
}

/** The body's lines as they arrive (UTF-8 sequences may be split across chunks). */
async function* lines(response: Response): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const splitter = createLineSplitter();
  for await (const chunk of chunks(response)) {
    yield* splitter.push(decoder.decode(chunk, { stream: true }));
  }
  yield* splitter.push(decoder.decode());
  yield* splitter.end();
}

/** GET /api/health. */
export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return getJson<HealthResponse>(ROUTES.health, signal);
}

/** GET /api/tracks: the cached tracks, most recently played first. */
export function listTracks(signal?: AbortSignal): Promise<TrackMeta[]> {
  return getJson<TrackMeta[]>(ROUTES.tracks, signal);
}

/**
 * POST /api/tracks: downloads the track into the server's cache (or finds it there), reporting
 * the steps and progress to `onEvent` as the NDJSON stream arrives. Resolves on 'done'; rejects
 * with the 'error' event's AppError, or BACKEND_DOWN when the stream ends without 'done'.
 */
export function loadTrack(
  id: VideoId,
  signal: AbortSignal,
  onEvent: (event: LoadTrackUpdate) => void,
): Promise<LoadedTrack> {
  return settle(signal, async () => {
    const body: LoadTrackRequest = { id };
    const response = await request(ROUTES.tracks, {
      method: 'POST',
      // Required by the server guard: a foreign page cannot send it without a preflight.
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    for await (const line of lines(response)) {
      const event = JSON.parse(line) as LoadTrackEvent;
      if (event.type === 'done') return { track: event.track, cached: event.cached };
      if (event.type === 'error') throw event.error;
      onEvent(event);
    }
    throw appError('BACKEND_DOWN', 'The load stream ended before the track was ready');
  });
}

/** GET the cached audio bytes, reporting 0..1 progress from Content-Length (none without it). */
export function fetchAudio(
  id: VideoId,
  signal: AbortSignal,
  onProgress?: (ratio: number) => void,
): Promise<ArrayBuffer> {
  return settle(signal, async () => {
    const response = await request(ROUTES.audio(id), { signal });
    // Number(null) is 0: no progress without the header.
    const total = Number(response.headers.get('Content-Length'));
    const parts: Uint8Array[] = [];
    let received = 0;
    for await (const chunk of chunks(response)) {
      parts.push(chunk);
      received += chunk.byteLength;
      if (total > 0) onProgress?.(Math.min(1, received / total));
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return bytes.buffer;
  });
}

/** DELETE /api/tracks/:id: removes the cached track (audio, thumbnail and entry). */
export function deleteTrack(id: VideoId): Promise<void> {
  return settle(undefined, async () => {
    await request(ROUTES.track(id), { method: 'DELETE' });
  });
}
