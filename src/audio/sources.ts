// Turns a TrackSource into LoadedAudio (bytes + metadata), so nothing downstream knows where the
// bytes came from. Files only for now; the YouTube branch arrives in Phase 3.
import { type AppError, appError } from '../../shared/errors.ts';
import type { LoadedAudio, LoadProgress, TrackSource } from './types.ts';

/**
 * Largest accepted file: 1 GiB covers the longest track (MAX_DURATION_S, 20 min) as 96 kHz /
 * 32-bit stereo WAV (1200 s × 96 000 × 4 B × 2 ≈ 922 MB).
 */
export const MAX_FILE_BYTES = 1024 ** 3;

/** Known audio extensions and the MIME type used when the browser reports none. */
const EXTENSION_MIME: Readonly<Record<string, string>> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  webm: 'audio/webm',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
};

type FileFacts = Pick<File, 'name' | 'type' | 'size'>;

/** The MIME type of a known audio extension, undefined otherwise (own keys only: no 'x.constructor'). */
function extensionMime(name: string): string | undefined {
  const dot = name.lastIndexOf('.');
  const extension = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  return Object.hasOwn(EXTENSION_MIME, extension) ? EXTENSION_MIME[extension] : undefined;
}

/** Null when the file looks like playable audio of an accepted size, else UNSUPPORTED_FILE. */
export function validateAudioFile(file: FileFacts): AppError | null {
  const known = file.type.startsWith('audio/') || extensionMime(file.name) !== undefined;
  if (!known) return appError('UNSUPPORTED_FILE', `${file.name} (${file.type || 'unknown type'})`);
  if (file.size === 0) return appError('UNSUPPORTED_FILE', `${file.name} is empty.`);
  if (file.size > MAX_FILE_BYTES) {
    return appError('UNSUPPORTED_FILE', `${file.name} is larger than 1 GiB.`);
  }
  return null;
}

/** The browser's type when it reports one (macOS says video/webm for .webm audio: still playable). */
export function audioMime(file: FileFacts): string {
  return file.type || extensionMime(file.name) || 'application/octet-stream';
}

/** The file name without its extension ('Song.mp3' → 'Song'). */
export function fileTitle(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw appError('CANCELLED');
}

/** Reads the source's bytes. Rejects with an AppError (CANCELLED when `signal` aborts). */
export async function loadSource(
  source: TrackSource,
  signal: AbortSignal,
  // Files report no progress (reading is instant next to decoding); YouTube downloads will.
  _onProgress: LoadProgress,
): Promise<LoadedAudio> {
  throwIfCancelled(signal);
  if (source.kind === 'youtube') throw appError('BACKEND_DOWN', 'YouTube links arrive in Phase 3');
  const { file } = source;
  const invalid = validateAudioFile(file);
  if (invalid) throw invalid;
  // A file moved or deleted since it was picked (Retry), or a cloud placeholder: unreadable.
  const bytes = await file.arrayBuffer().catch((error: unknown) => {
    throw appError('DECODE_FAILED', String(error));
  });
  throwIfCancelled(signal);
  return {
    info: {
      key: `file:${file.name}:${file.size}`,
      videoId: null,
      title: fileTitle(file.name),
      artist: null,
      // Known after loadedmetadata: the session fills it in.
      duration: 0,
      thumbnailUrl: null,
    },
    bytes,
    mime: audioMime(file),
  };
}
