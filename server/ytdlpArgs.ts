// The yt-dlp command line for one download (pure, snapshot-tested). See docs/decisions.md, Spike C.
import { MAX_DURATION_S } from '../shared/limits.ts';
import { canonicalUrl, type VideoId } from '../shared/youtube.ts';

export interface ArgsOptions {
  /** Deno is absent: let yt-dlp solve YouTube's challenges with Node instead. */
  jsRuntimeNode: boolean;
  /** The user's yt-dlp config file (cookies, PO-token plugin); any other config is ignored. */
  configPath: string | null;
}

/**
 * Audio only (no ffmpeg), thumbnail, one VZP line per progress tick and one VZM JSON line at the
 * end. A live or too-long video exits with code 101 (--break-match-filters). The URL is rebuilt
 * from the validated id and follows '--', so nothing from the client can become an option.
 */
export function buildArgs(part: string, id: VideoId, options: ArgsOptions): string[] {
  // '%' starts an output-template field: a literal one in the cache path must be doubled.
  const dir = part.replaceAll('%', '%%');
  return [
    '--ignore-config',
    ...(options.configPath === null ? [] : ['--config-locations', options.configPath]),
    '--no-playlist',
    '--newline',
    // --print implies --quiet, which would also hide the progress lines.
    '--progress',
    '--no-mtime',
    '--progress-template',
    'download:VZP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
    '-f',
    'bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio',
    '--break-match-filters',
    `!is_live & duration <=? ${MAX_DURATION_S}`,
    '--write-thumbnail',
    '-o',
    `${dir}/audio.%(ext)s`,
    '-o',
    `thumbnail:${dir}/thumb.%(ext)s`,
    '--print',
    // `j` is single-line JSON (`#j` would pretty-print across lines).
    'after_move:VZM %(.{id,title,artist,track,creator,uploader,channel,duration,ext})j',
    ...(options.jsRuntimeNode ? ['--js-runtimes', 'node'] : []),
    '--',
    canonicalUrl(id),
  ];
}
