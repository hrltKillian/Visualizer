// GET /api/health: the yt-dlp version and the JS runtime yt-dlp will use. Nothing else, so the
// health only fails when the server itself is unreachable.
import { execFile } from 'node:child_process';
import type { HealthResponse } from '../shared/api.ts';
import type { ServerConfig } from './config.ts';

const MEMO_MS = 30_000;
const PROBE_TIMEOUT_MS = 10_000;

export interface Health {
  get(): Promise<HealthResponse>;
  /** 'deno' when `deno --version` runs; else 'node' (always there), passed with --js-runtimes. */
  jsRuntime(): Promise<'deno' | 'node'>;
}

/** Probes are memoised 30 s; a failed yt-dlp probe is forgotten at once, so a fix shows up. */
export function createHealth(config: ServerConfig, now: () => number = Date.now): Health {
  let memo: { at: number; probe: Promise<HealthResponse> } | null = null;

  const probe = (): Promise<HealthResponse> => {
    if (memo === null || now() - memo.at >= MEMO_MS) {
      const entry = {
        at: now(),
        probe: Promise.all([version(config.ytdlpPath), version('deno')]).then(
          ([ytdlp, deno]): HealthResponse => ({
            ytdlp: ytdlp === null ? null : { version: ytdlp },
            jsRuntime: deno === null ? 'node' : 'deno',
          }),
        ),
      };
      memo = entry;
      void entry.probe.then((result) => {
        if (result.ytdlp === null && memo === entry) memo = null;
      });
    }
    return memo.probe;
  };

  return {
    get: probe,
    async jsRuntime() {
      return (await probe()).jsRuntime;
    },
  };
}

/** First line of `<command> --version`, or null when it cannot run. */
function version(command: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, ['--version'], { timeout: PROBE_TIMEOUT_MS }, (error, stdout) => {
      resolve(error ? null : stdout.split('\n', 1)[0]?.trim() || null);
    });
  });
}
