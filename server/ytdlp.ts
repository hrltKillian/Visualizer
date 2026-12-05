// Runs one yt-dlp download in its own process group and reports its progress.
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { LoadTrackEvent } from '../shared/api.ts';
import { type AppError, appError } from '../shared/errors.ts';
import { MAX_DURATION_S } from '../shared/limits.ts';
import { classifyFailure, type DownloadMeta, parseLine } from './ytdlpOutput.ts';

const KILL_GRACE_MS = 2000;
/** Enough stderr to classify a failure; older lines are dropped. */
const STDERR_LINES = 50;

export interface Download {
  /** The checked metadata on success, else the classified error (CANCELLED after kill()). */
  readonly result: Promise<DownloadMeta | AppError>;
  /**
   * SIGTERM to the whole process group (yt-dlp and its Deno/Node solver), SIGKILL 2 s later.
   * Resolves on the child's 'close': on macOS a group probe reports zombies as gone too early.
   */
  kill(): Promise<void>;
}

/**
 * Spawns yt-dlp (no shell, detached so it leads its own process group) with `args` writing into
 * `part`. Emits 'downloading' at the first VZP line, then each known progress ratio.
 */
export function startDownload(
  ytdlpPath: string,
  args: readonly string[],
  part: string,
  emit: (event: LoadTrackEvent) => void,
): Download {
  const child = spawn(ytdlpPath, args, {
    shell: false,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stderr: string[] = [];
  let meta: DownloadMeta | null = null;
  let downloading = false;
  let killed = false;
  let spawnError: NodeJS.ErrnoException | undefined;
  let killTimer: NodeJS.Timeout | undefined;

  const onLine = (line: string, fromStderr: boolean): void => {
    const parsed = parseLine(line);
    if (parsed?.kind === 'meta') {
      meta = parsed.meta;
    } else if (parsed?.kind === 'progress') {
      if (!downloading) emit({ type: 'step', step: 'downloading' });
      downloading = true;
      if (parsed.ratio !== null) emit({ type: 'progress', ratio: parsed.ratio });
    } else if (fromStderr) {
      stderr.push(line);
      if (stderr.length > STDERR_LINES) stderr.shift();
    }
  };
  createInterface({ input: child.stdout }).on('line', (line) => onLine(line, false));
  createInterface({ input: child.stderr }).on('line', (line) => onLine(line, true));

  child.once('error', (error) => {
    spawnError = error;
  });
  // 'close' follows the exit once the pipes are drained (and also follows a spawn 'error').
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve));

  const signalGroup = (signal: NodeJS.Signals): void => {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, signal);
    } catch {
      // ESRCH: the group is already gone.
    }
  };

  const result = closed.then((exitCode): Promise<DownloadMeta | AppError> | AppError => {
    clearTimeout(killTimer);
    if (killed) return appError('CANCELLED');
    if (exitCode !== 0 || meta === null) return classifyFailure({ exitCode, stderr, spawnError });
    return checkDownload(meta, part);
  });

  return {
    result,
    kill() {
      if (!killed) {
        killed = true;
        signalGroup('SIGTERM');
        killTimer = setTimeout(() => signalGroup('SIGKILL'), KILL_GRACE_MS);
      }
      return closed.then(() => undefined);
    },
  };
}

/** The filter allows an unknown duration (`<=?`): check it again, and that the audio is there. */
async function checkDownload(meta: DownloadMeta, part: string): Promise<DownloadMeta | AppError> {
  if (!(meta.duration <= MAX_DURATION_S)) return appError('TOO_LONG_OR_LIVE', `${meta.duration} s`);
  try {
    await access(join(part, `audio.${meta.ext}`));
    return meta;
  } catch {
    return appError('UNKNOWN', `yt-dlp exited without writing audio.${meta.ext}`);
  }
}
