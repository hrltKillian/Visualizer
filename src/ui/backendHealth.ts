// What the local API's health means for the landing: whether YouTube links can load, and which
// notice the health banner shows. Pure, so the link field, paste and banner agree.
import type { ErrorCode } from '../../shared/errors.ts';
import type { BackendState } from '../app/types.ts';

/** Why YouTube links cannot load right now; null while they can (or the health is not known yet). */
export function youtubeBlocker(backend: BackendState): ErrorCode | null {
  if (backend.status === 'down') return backend.code;
  if (backend.status === 'up' && backend.health.ytdlp === null) return 'YTDLP_MISSING';
  return null;
}

export interface BannerState {
  code: ErrorCode;
  /** A note rather than a warning: YouTube still works, maybe slower or with fewer formats. */
  quiet: boolean;
}

/**
 * The banner for `backend`, null when there is nothing to say (health unknown, or healthy).
 * Without Deno yt-dlp falls back to Node, or to no solver at all: both earn the quiet note.
 */
export function bannerState(backend: BackendState): BannerState | null {
  const blocker = youtubeBlocker(backend);
  if (blocker) return { code: blocker, quiet: false };
  if (backend.status === 'up' && backend.health.jsRuntime !== 'deno') {
    return { code: 'JS_RUNTIME_MISSING', quiet: true };
  }
  return null;
}
