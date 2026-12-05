// Typed error codes shared by the client and the local server, with their user-facing text.

export const ERROR_CODES = [
  'INVALID_URL',
  'PLAYLIST_ONLY',
  'FORBIDDEN',
  'NOT_FOUND',
  'BACKEND_DOWN',
  'YTDLP_MISSING',
  'JS_RUNTIME_MISSING',
  'YTDLP_OUTDATED',
  'YT_BLOCKED',
  'BOT_CHECK',
  'VIDEO_UNAVAILABLE',
  'VIDEO_PRIVATE',
  'AGE_RESTRICTED',
  'TOO_LONG_OR_LIVE',
  'NETWORK',
  'UNSUPPORTED_FILE',
  'DECODE_FAILED',
  'ANALYSIS_FAILED',
  'GPU_UNAVAILABLE',
  'DEVICE_LOST',
  'STORAGE_FULL',
  'EXPORT_UNSUPPORTED',
  'EXPORT_FAILED',
  'CANCELLED',
  'UNKNOWN',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface AppError {
  readonly code: ErrorCode;
  /** Technical detail (e.g. the last yt-dlp ERROR line), shown collapsed. */
  readonly detail?: string;
}

export type ErrorAction =
  | { kind: 'copy'; label: string; text: string }
  | { kind: 'retry' }
  | { kind: 'back' };

export interface ErrorText {
  title: string;
  message: string;
  action?: ErrorAction;
}

const UPGRADE: ErrorAction = {
  kind: 'copy',
  label: 'Copy update command',
  text: 'brew upgrade yt-dlp',
};

export const ERROR_TEXT: Readonly<Record<ErrorCode, ErrorText>> = {
  INVALID_URL: {
    title: 'Not a YouTube link',
    message: 'Paste a youtube.com, youtu.be or music.youtube.com video link.',
    action: { kind: 'back' },
  },
  PLAYLIST_ONLY: {
    title: 'Playlist link',
    message: 'This link points to a playlist, not a video. Open one video and paste its link.',
    action: { kind: 'back' },
  },
  FORBIDDEN: {
    title: 'Request refused',
    message: 'The local API only answers this app (same origin).',
  },
  NOT_FOUND: {
    title: 'Not found',
    message: 'This track is not in the local cache any more.',
    action: { kind: 'retry' },
  },
  BACKEND_DOWN: {
    title: 'Local server unreachable',
    message: 'Start the app with `pnpm dev` (or `pnpm preview`). Audio files still work.',
    action: { kind: 'retry' },
  },
  YTDLP_MISSING: {
    title: 'yt-dlp is not installed',
    message: 'YouTube links need yt-dlp. Install it, then retry. Audio files work without it.',
    action: { kind: 'copy', label: 'Copy install command', text: 'brew install yt-dlp' },
  },
  JS_RUNTIME_MISSING: {
    title: 'yt-dlp needs a JavaScript runtime',
    message:
      'yt-dlp solves YouTube challenges with Deno. Reinstalling yt-dlp with Homebrew adds it.',
    action: { kind: 'copy', label: 'Copy install command', text: 'brew install deno' },
  },
  YTDLP_OUTDATED: {
    title: 'yt-dlp is out of date',
    message: 'YouTube changed something. Update yt-dlp, then retry.',
    action: UPGRADE,
  },
  YT_BLOCKED: {
    title: 'YouTube refused the download',
    message:
      'Update yt-dlp first. If it persists, configure a PO-token provider plugin (see the README).',
    action: UPGRADE,
  },
  BOT_CHECK: {
    title: 'YouTube asks for a bot check',
    message: 'Wait a little, or configure cookies for yt-dlp (see the README).',
    action: { kind: 'retry' },
  },
  VIDEO_UNAVAILABLE: {
    title: 'Video unavailable',
    message: 'This video was removed or is not available in your country.',
    action: { kind: 'back' },
  },
  VIDEO_PRIVATE: {
    title: 'Private video',
    message: 'This video is private.',
    action: { kind: 'back' },
  },
  AGE_RESTRICTED: {
    title: 'Age-restricted video',
    message: 'This video needs a signed-in account. Configure cookies for yt-dlp (see the README).',
    action: { kind: 'back' },
  },
  TOO_LONG_OR_LIVE: {
    title: 'Too long or live',
    message: 'Live streams and tracks longer than 20 minutes are not supported.',
    action: { kind: 'back' },
  },
  NETWORK: {
    title: 'Network error',
    message: 'Check your connection, then retry.',
    action: { kind: 'retry' },
  },
  UNSUPPORTED_FILE: {
    title: 'Unsupported file',
    message: 'Drop an audio file (MP3, WAV, FLAC, M4A, OGG, WebM) or a .json preset.',
    action: { kind: 'back' },
  },
  DECODE_FAILED: {
    title: 'Could not decode the audio',
    message: 'The browser could not read this audio file.',
    action: { kind: 'back' },
  },
  ANALYSIS_FAILED: {
    title: 'Analysis failed',
    message: 'Something went wrong while analysing the track.',
    action: { kind: 'retry' },
  },
  GPU_UNAVAILABLE: {
    title: 'Graphics unavailable',
    message: 'Neither WebGPU nor WebGL2 is available in this browser. Try a recent Chrome.',
  },
  DEVICE_LOST: {
    title: 'Graphics device lost',
    message: 'The GPU was reset. The visuals have been restored.',
  },
  STORAGE_FULL: {
    title: 'Storage unavailable',
    message: 'Settings and presets cannot be saved right now. Export your presets to keep them.',
  },
  EXPORT_UNSUPPORTED: {
    title: 'Export not supported',
    message: 'This browser cannot encode video at the chosen size. Try a smaller size.',
  },
  EXPORT_FAILED: {
    title: 'Export failed',
    message: 'The video export stopped. No file was written.',
    action: { kind: 'retry' },
  },
  CANCELLED: {
    title: 'Cancelled',
    message: 'The operation was cancelled.',
  },
  UNKNOWN: {
    title: 'Something went wrong',
    message: 'An unexpected error occurred.',
    action: { kind: 'retry' },
  },
};

export function appError(code: ErrorCode, detail?: string): AppError {
  return detail === undefined ? { code } : { code, detail };
}

export function isAppError(value: unknown): value is AppError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    (ERROR_CODES as readonly string[]).includes((value as { code: string }).code)
  );
}
