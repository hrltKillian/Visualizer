import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoadTrackEvent, TrackMeta } from '../../shared/api.ts';
import { appError } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import { audioMime, fileTitle, loadSource, MAX_FILE_BYTES, validateAudioFile } from './sources.ts';
import type { LoadStep } from './types.ts';

const facts = (name: string, type = '', size = 1000) => ({ name, type, size });

describe('validateAudioFile', () => {
  it('accepts an audio MIME type whatever the extension', () => {
    expect(validateAudioFile(facts('track', 'audio/x-weird'))).toBeNull();
  });

  it('accepts every known extension without a MIME type, in any case', () => {
    for (const ext of ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'webm', 'aif']) {
      expect(validateAudioFile(facts(`a.${ext}`))).toBeNull();
    }
    expect(validateAudioFile(facts('Song.AIFF'))).toBeNull();
    // macOS reports .webm as video: the extension still vouches for it.
    expect(validateAudioFile(facts('rip.webm', 'video/webm'))).toBeNull();
  });

  it('refuses other files', () => {
    expect(validateAudioFile(facts('notes.txt', 'text/plain'))?.code).toBe('UNSUPPORTED_FILE');
    expect(validateAudioFile(facts('mp3'))?.code).toBe('UNSUPPORTED_FILE');
    expect(validateAudioFile(facts('clip.mp4', 'video/mp4'))?.code).toBe('UNSUPPORTED_FILE');
    expect(validateAudioFile(facts('a.constructor'))?.code).toBe('UNSUPPORTED_FILE');
  });

  it('refuses empty files and files over the size cap', () => {
    expect(validateAudioFile(facts('a.mp3', '', 0))?.code).toBe('UNSUPPORTED_FILE');
    expect(validateAudioFile(facts('a.wav', '', MAX_FILE_BYTES))).toBeNull();
    expect(validateAudioFile(facts('a.wav', '', MAX_FILE_BYTES + 1))?.code).toBe(
      'UNSUPPORTED_FILE',
    );
  });

  it('caps at a size that holds 20 minutes of 96 kHz / 32-bit stereo WAV', () => {
    expect(MAX_FILE_BYTES).toBeGreaterThan(1200 * 96_000 * 4 * 2);
  });
});

describe('audioMime', () => {
  it('prefers the browser type, else derives it from the extension', () => {
    expect(audioMime(facts('a.flac', 'audio/x-flac'))).toBe('audio/x-flac');
    expect(audioMime(facts('a.flac'))).toBe('audio/flac');
    expect(audioMime(facts('a.M4A'))).toBe('audio/mp4');
  });
});

describe('fileTitle', () => {
  it('drops the last extension only', () => {
    expect(fileTitle('Artist - Song.mp3')).toBe('Artist - Song');
    expect(fileTitle('v1.2 mix.wav')).toBe('v1.2 mix');
    expect(fileTitle('.mp3')).toBe('.mp3');
    expect(fileTitle('noext')).toBe('noext');
  });
});

const noProgress = (): void => {};

describe('loadSource', () => {
  it('reads a file into LoadedAudio with a stable key and no duration yet', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'My Song.mp3', { type: 'audio/mpeg' });
    const audio = await loadSource(
      { kind: 'file', file },
      new AbortController().signal,
      noProgress,
    );
    expect(audio.info).toEqual({
      key: 'file:My Song.mp3:3',
      videoId: null,
      title: 'My Song',
      artist: null,
      duration: 0,
      thumbnailUrl: null,
    });
    expect(audio.mime).toBe('audio/mpeg');
    expect(Array.from(new Uint8Array(audio.bytes))).toEqual([1, 2, 3]);
  });

  it('rejects unsupported files', async () => {
    const file = new File(['hi'], 'notes.txt', { type: 'text/plain' });
    await expect(
      loadSource({ kind: 'file', file }, new AbortController().signal, noProgress),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE' });
  });

  it('rejects with DECODE_FAILED when the file can no longer be read', async () => {
    const file = new File([new Uint8Array(4)], 'gone.mp3', { type: 'audio/mpeg' });
    file.arrayBuffer = () => Promise.reject(new DOMException('moved', 'NotReadableError'));
    await expect(
      loadSource({ kind: 'file', file }, new AbortController().signal, noProgress),
    ).rejects.toMatchObject({ code: 'DECODE_FAILED', detail: 'NotReadableError: moved' });
  });

  it('rejects with CANCELLED once the signal has aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const file = new File([new Uint8Array(4)], 'a.wav');
    await expect(loadSource({ kind: 'file', file }, controller.signal, noProgress)).rejects.toEqual(
      appError('CANCELLED'),
    );
  });
});

describe('loadSource (YouTube)', () => {
  const ID = 'dQw4w9WgXcQ' as VideoId;
  const META: TrackMeta = {
    id: ID,
    title: 'Never Gonna Give You Up',
    artist: null,
    channel: 'Rick Astley',
    duration: 213,
    audioMime: 'audio/webm',
    bytes: 4,
    hasThumbnail: true,
    addedAt: 1,
    lastPlayedAt: 2,
  };

  const ndjson = (events: readonly LoadTrackEvent[]): string =>
    events.map((event) => `${JSON.stringify(event)}\n`).join('');

  /** The local API: POST /api/tracks streams `events`, GET .../audio serves 4 bytes in 2 chunks. */
  function stubApi(events: readonly LoadTrackEvent[]) {
    const fetch = vi.fn(async (url: string) => {
      if (url === '/api/tracks') return new Response(ndjson(events));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2]));
          controller.enqueue(new Uint8Array([3, 4]));
          controller.close();
        },
      });
      return new Response(body, { headers: { 'Content-Length': '4' } });
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  const recorder = () => {
    const steps: [LoadStep, number][] = [];
    return {
      steps,
      onProgress: (step: LoadStep, progress: number) => steps.push([step, progress]),
    };
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports the steps, then fetches the cached bytes', async () => {
    const fetch = stubApi([
      { type: 'step', step: 'downloading' },
      { type: 'progress', ratio: 0.5 },
      { type: 'done', track: META, cached: false },
    ]);
    const { steps, onProgress } = recorder();
    const audio = await loadSource(
      { kind: 'youtube', id: ID, start: 30 },
      new AbortController().signal,
      onProgress,
    );
    expect(audio.info).toEqual({
      key: `yt:${ID}`,
      videoId: ID,
      title: 'Never Gonna Give You Up',
      artist: 'Rick Astley',
      duration: 213,
      thumbnailUrl: `/api/tracks/${ID}/thumbnail`,
    });
    expect(audio.mime).toBe('audio/webm');
    expect(Array.from(new Uint8Array(audio.bytes))).toEqual([1, 2, 3, 4]);
    expect(steps).toEqual([
      ['fetching', 0],
      ['downloading', 0],
      ['downloading', 0.5],
      ['downloading', 0.5],
      ['downloading', 1],
    ]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/tracks',
      `/api/tracks/${ID}/audio`,
    ]);
  });

  it('never moves the bar back (a re-estimated total, the local transfer after 100 %)', async () => {
    stubApi([
      { type: 'step', step: 'downloading' },
      { type: 'progress', ratio: 0.6 },
      { type: 'progress', ratio: 0.4 },
      { type: 'progress', ratio: 1 },
      { type: 'done', track: META, cached: false },
    ]);
    const { steps, onProgress } = recorder();
    await loadSource({ kind: 'youtube', id: ID }, new AbortController().signal, onProgress);
    expect(steps.slice(2).map(([, progress]) => progress)).toEqual([0.6, 0.6, 1, 1, 1]);
  });

  it('prefers the artist and drops a missing thumbnail', async () => {
    stubApi([
      { type: 'done', track: { ...META, artist: 'Rick', hasThumbnail: false }, cached: true },
    ]);
    const audio = await loadSource(
      { kind: 'youtube', id: ID },
      new AbortController().signal,
      noProgress,
    );
    expect(audio.info).toMatchObject({ artist: 'Rick', thumbnailUrl: null });
  });

  it("rejects with the server's error", async () => {
    stubApi([{ type: 'error', error: appError('TOO_LONG_OR_LIVE') }]);
    await expect(
      loadSource({ kind: 'youtube', id: ID }, new AbortController().signal, noProgress),
    ).rejects.toEqual(appError('TOO_LONG_OR_LIVE'));
  });

  it('rejects with CANCELLED when aborted during the download, without fetching the bytes', async () => {
    const fetch = stubApi([
      { type: 'step', step: 'downloading' },
      { type: 'done', track: META, cached: false },
    ]);
    const controller = new AbortController();
    const abortOnDownload = (step: LoadStep): void => {
      if (step === 'downloading') controller.abort();
    };
    await expect(
      loadSource({ kind: 'youtube', id: ID }, controller.signal, abortOnDownload),
    ).rejects.toEqual(appError('CANCELLED'));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
