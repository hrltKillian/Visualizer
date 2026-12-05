// Reading yt-dlp's output (pure): VZP/VZM lines from either stream, and failures as ErrorCodes.
import { type AppError, appError, type ErrorCode } from '../shared/errors.ts';

/** What the VZM line tells about a finished download, with yt-dlp's field fallbacks applied. */
export interface DownloadMeta {
  id: string;
  title: string;
  artist: string | null;
  channel: string | null;
  /** seconds */
  duration: number;
  /** Audio file extension: the file is <part>/audio.<ext>. */
  ext: string;
}

export type OutputLine =
  | { kind: 'progress'; ratio: number | null }
  | { kind: 'meta'; meta: DownloadMeta };

/** A VZP (progress) or VZM (metadata) line, read from stdout or stderr; null for anything else. */
export function parseLine(line: string): OutputLine | null {
  if (line.startsWith('VZP ')) return { kind: 'progress', ratio: progressRatio(line.slice(4)) };
  if (!line.startsWith('VZM ')) return null;
  const meta = parseMeta(line.slice(4));
  return meta === null ? null : { kind: 'meta', meta };
}

/** "<downloaded> <total> <estimate>": missing fields are "NA"; the estimate may be a float. */
function progressRatio(fields: string): number | null {
  const [done, total, estimate] = fields.split(' ').map(Number);
  const size = total !== undefined && total > 0 ? total : estimate;
  if (!(done !== undefined && done >= 0 && size !== undefined && size > 0)) return null;
  return Math.min(done / size, 1);
}

// The extension ends up in a file path: letters and digits only.
const EXT_RE = /^[a-z0-9]+$/;

function parseMeta(json: string): DownloadMeta | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  // Missing fields are omitted by yt-dlp, not null.
  const fields = raw as Record<string, unknown>;
  const { id, duration, ext } = fields;
  if (typeof id !== 'string' || typeof duration !== 'number' || typeof ext !== 'string')
    return null;
  if (!EXT_RE.test(ext)) return null;
  return {
    id,
    title: text(fields.title) ?? id,
    artist: text(fields.artist) ?? text(fields.creator),
    channel: text(fields.channel) ?? text(fields.uploader),
    duration,
    ext,
  };
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export interface Failure {
  /** null when the process died from a signal or never started. */
  exitCode: number | null;
  /** The last stderr lines, oldest first. */
  stderr: readonly string[];
  spawnError?: NodeJS.ErrnoException;
}

/** yt-dlp's exit code when a --break-match-filters filter rejects the video. */
const EXIT_FILTERED = 101;

// The only WARNING that explains a failure: everything else is matched on ERROR lines, because
// warnings such as "forcing SABR streaming" also show up on downloads that succeed.
const JS_RUNTIME_RE = /No supported JavaScript runtime/;

// First match wins: what the video is (private, age, bot check) before why the tool failed, and
// the generic "not available" last ("This live stream recording is not available" included).
const RULES: ReadonlyArray<readonly [RegExp, ErrorCode]> = [
  [/Private video/i, 'VIDEO_PRIVATE'],
  [/Sign in to confirm your age|age-restricted/i, 'AGE_RESTRICTED'],
  // A rate limit or captcha calls for the same remedy as the bot check: wait, or use cookies.
  [/confirm you[’']re not a bot|captcha|rate-limited|try again later|HTTP Error 429/i, 'BOT_CHECK'],
  [JS_RUNTIME_RE, 'JS_RUNTIME_MISSING'],
  [/HTTP Error 403|SABR|PO Token/i, 'YT_BLOCKED'],
  [/nsig|Signature extraction|Requested format is not available/i, 'YTDLP_OUTDATED'],
  [/urlopen error|timed out|Connection (reset|refused)|nodename nor servname/i, 'NETWORK'],
  [/Video unavailable|This video is unavailable|not available|removed/i, 'VIDEO_UNAVAILABLE'],
];

/** Turns a failed run (no usable VZM) into an AppError; detail = the last ERROR line. */
export function classifyFailure({ exitCode, stderr, spawnError }: Failure): AppError {
  if (spawnError !== undefined) {
    return appError(spawnError.code === 'ENOENT' ? 'YTDLP_MISSING' : 'UNKNOWN', spawnError.message);
  }
  // A filtered video exits 101; exit 0 without a VZM line means the same (nothing downloaded).
  if (exitCode === EXIT_FILTERED || exitCode === 0) return appError('TOO_LONG_OR_LIVE');
  const relevant = stderr.filter((line) => line.startsWith('ERROR:') || JS_RUNTIME_RE.test(line));
  const rule = RULES.find(([pattern]) => relevant.some((line) => pattern.test(line)));
  const detail = stderr.findLast((line) => line.startsWith('ERROR:')) ?? stderr.at(-1);
  return appError(rule?.[1] ?? 'UNKNOWN', detail);
}
