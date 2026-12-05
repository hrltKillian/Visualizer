// localApi(): the yt-dlp API mounted in the Vite dev and preview servers (same process, same origin).
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { createCache } from './cache.ts';
import { resolveConfig, type ServerConfig } from './config.ts';
import { createHealth } from './health.ts';
import { createJobs } from './jobs.ts';
import { startLoad } from './load.ts';
import { createRouter, type Middleware } from './router.ts';

export interface LocalApi {
  handle: Middleware;
  /** Cancels every running download (server shutdown). */
  killAll(): Promise<void>;
}

/** Wires the modules together. No side effect: the cache folder is created on first use. */
export function createLocalApi(config: ServerConfig): LocalApi {
  const cache = createCache(config.cacheDir, config.cacheCapBytes);
  const health = createHealth(config);
  const jobs = createJobs((id, emit, after) =>
    startLoad({ config, cache, health }, id, emit, after),
  );
  return { handle: createRouter({ cache, health, jobs }), killAll: jobs.killAll };
}

/** Never active in a build or under Vitest; `config` defaults to the environment. */
export function localApi(config?: ServerConfig): Plugin {
  const mount = (server: ViteDevServer | PreviewServer): void => {
    const api = createLocalApi(config ?? resolveConfig());
    // Added from the hook itself: after Vite's host check, before its own middlewares.
    server.middlewares.use(api.handle);
    server.httpServer?.once('close', () => void api.killAll());
  };
  return {
    name: 'visualizer-local-api',
    apply: (_, env) => env.command === 'serve' && env.mode !== 'test',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}
