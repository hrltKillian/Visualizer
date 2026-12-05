import { describe, expect, it } from 'vitest';
import { appError } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import { audioMime, fileTitle, loadSource, MAX_FILE_BYTES, validateAudioFile } from './sources.ts';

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

describe('loadSource', () => {
  const noProgress = (): void => {};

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

  it('does not load YouTube links before Phase 3', async () => {
    await expect(
      loadSource(
        { kind: 'youtube', id: 'dQw4w9WgXcQ' as VideoId },
        new AbortController().signal,
        noProgress,
      ),
    ).rejects.toMatchObject({ code: 'BACKEND_DOWN' });
  });
});
