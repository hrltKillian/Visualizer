// One track load: yt-dlp downloads into <id>.part/, the cache commits it, then the cap is enforced.
import type { LoadTrackEvent } from '../shared/api.ts';
import { appError, isAppError } from '../shared/errors.ts';
import type { VideoId } from '../shared/youtube.ts';
import type { Cache } from './cache.ts';
import type { ServerConfig } from './config.ts';
import type { Health } from './health.ts';
import { type Download, startDownload } from './ytdlp.ts';
import { buildArgs } from './ytdlpArgs.ts';

export interface LoadDeps {
  config: ServerConfig;
  cache: Cache;
  health: Pick<Health, 'jsRuntime'>;
}

/**
 * Starts loading `id` once `after` settles (a previous load of the same id still being cancelled
 * owns <id>.part/ until then). Emits fetching at once, then the download's events, and ends with
 * done or error. Returns cancel(): kills the download, removes the part folder, emits nothing more.
 */
export function startLoad(
  deps: LoadDeps,
  id: VideoId,
  emit: (event: LoadTrackEvent) => void,
  after: Promise<void>,
): () => Promise<void> {
  const { config, cache, health } = deps;
  let cancelled = false;
  let download: Download | null = null;

  const run = async (): Promise<LoadTrackEvent | null> => {
    await after;
    const [part, jsRuntime] = await Promise.all([cache.preparePart(id), health.jsRuntime()]);
    if (cancelled) return null;
    const options = { jsRuntimeNode: jsRuntime === 'node', configPath: config.ytdlpConfig };
    download = startDownload(config.ytdlpPath, buildArgs(part, id, options), part, emit);
    const result = await download.result;
    if (isAppError(result)) return { type: 'error', error: result };
    const track = await cache.commit(id, result);
    // The track is in place: a failed eviction must not turn it into an error.
    await cache.enforceCap(id).catch(() => undefined);
    return { type: 'done', track, cached: false };
  };

  emit({ type: 'step', step: 'fetching' });
  const finished = run()
    .catch(
      (error: unknown): LoadTrackEvent => ({
        type: 'error',
        error: appError('UNKNOWN', String(error)),
      }),
    )
    .then(async (event) => {
      if (event?.type !== 'done') await cache.removePart(id).catch(() => undefined);
      if (event !== null && !cancelled) emit(event);
    });

  return async () => {
    cancelled = true;
    await download?.kill();
    await finished;
  };
}
