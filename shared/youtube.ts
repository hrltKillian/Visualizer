// YouTube input parsing and id validation, shared by the client (UX) and the server (security).

export type VideoId = string & { readonly __brand: 'VideoId' };

export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export type ParseFailure = 'empty' | 'not-youtube' | 'no-video-id' | 'playlist-only';

export type ParseResult =
  | { ok: true; id: VideoId; start?: number }
  | { ok: false; reason: ParseFailure };

export function isVideoId(value: string): value is VideoId {
  return VIDEO_ID_RE.test(value);
}

/** The only URL ever given to yt-dlp: rebuilt server-side from a validated id. */
export function canonicalUrl(id: VideoId): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

// Exact hostnames only: a suffix match would let 'youtube.com.evil.com' through.
const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
]);

/** Path prefixes whose next segment is the id: /shorts/ID, /embed/ID, ... */
const ID_PATH_PREFIXES: ReadonlySet<string> = new Set(['shorts', 'embed', 'live', 'v', 'e']);

/** '90', '90s', '2m', '1m30s', '1h2m3s' (the empty string matches too and sums to zero). */
const TIMESTAMP_RE = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/;

/**
 * Parses anything a user may paste: watch?v=, youtu.be/, /shorts/, /embed/, /live/, /v/,
 * music./m./www. hosts, youtube-nocookie.com, a bare 11-char id, and t=/start= timestamps.
 * list/si/index params are ignored; a playlist-only link is rejected. Never throws.
 */
export function parseYouTubeInput(input: string): ParseResult {
  const text = input.trim();
  if (text === '') return { ok: false, reason: 'empty' };
  if (isVideoId(text)) return { ok: true, id: text };

  // URL.parse returns null instead of throwing on garbage.
  const url = URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (url === null || !YOUTUBE_HOSTS.has(url.hostname)) return { ok: false, reason: 'not-youtube' };

  const candidate = idCandidate(url);
  if (!candidate) {
    return { ok: false, reason: url.searchParams.has('list') ? 'playlist-only' : 'no-video-id' };
  }
  if (!isVideoId(candidate)) return { ok: false, reason: 'no-video-id' };

  const start = startSeconds(url);
  return start === undefined ? { ok: true, id: candidate } : { ok: true, id: candidate, start };
}

/** The raw (unvalidated) id for the URL's path form, if it has one. */
function idCandidate(url: URL): string | undefined {
  const [first, second] = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'youtu.be') return first;
  if (first === 'watch') return url.searchParams.get('v') ?? undefined;
  return first !== undefined && ID_PATH_PREFIXES.has(first) ? second : undefined;
}

/** First valid t=/start= value, from the query then the #t= fragment. */
function startSeconds(url: URL): number | undefined {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const values = [url.searchParams.get('t'), url.searchParams.get('start'), fragment.get('t')];
  for (const value of values) {
    const seconds = value === null ? undefined : timestampSeconds(value);
    if (seconds !== undefined) return seconds;
  }
  return undefined;
}

/** Whole seconds, or undefined when invalid or zero (a zero start is the default anyway). */
function timestampSeconds(value: string): number | undefined {
  const match = TIMESTAMP_RE.exec(value);
  if (match === null) return undefined;
  const [, hours = '0', minutes = '0', seconds = '0'] = match;
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}
