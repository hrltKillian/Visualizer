// Local API configuration, resolved once from the environment (a plain object, injected in tests).
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CACHE_CAP_BYTES } from '../shared/limits.ts';

export interface ServerConfig {
  /** yt-dlp executable, looked up in PATH when bare (YTDLP_PATH). */
  ytdlpPath: string;
  /** Cache root, outside the Vite root: no watcher churn, never served statically. */
  cacheDir: string;
  cacheCapBytes: number;
  /** Optional yt-dlp config file (cookies, PO-token plugin), given with --config-locations. */
  ytdlpConfig: string | null;
}

/** Reads YTDLP_PATH, VISUALIZER_CACHE_DIR, VISUALIZER_CACHE_MAX_MB and VISUALIZER_YTDLP_CONFIG. */
export function resolveConfig(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): ServerConfig {
  const capMb = Number(env.VISUALIZER_CACHE_MAX_MB);
  return {
    ytdlpPath: env.YTDLP_PATH || 'yt-dlp',
    cacheDir: env.VISUALIZER_CACHE_DIR || defaultCacheDir(env, platform, home),
    cacheCapBytes: capMb > 0 ? capMb * 1024 ** 2 : CACHE_CAP_BYTES,
    ytdlpConfig: env.VISUALIZER_YTDLP_CONFIG || null,
  };
}

function defaultCacheDir(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string {
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'visualizer');
  return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'visualizer');
}
