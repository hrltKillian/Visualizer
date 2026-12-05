// Spike C (Phase 0): runs yt-dlp with the exact argv planned for server/ (plan 6.1) and reports
// timings, VZP/VZM parsing, written files and the process-group kill. Deleted in Phase 3.
// Usage: node spikes/ytdlp.node.ts <videoId|url> [--kill-after-ms N] [--runtime node]
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { canonicalUrl, isVideoId, parseYouTubeInput, type VideoId } from '../shared/youtube.ts';

const KILL_GRACE_MS = 2000;
const POLL_MS = 50;

type Stream = 'stdout' | 'stderr';
type Parsed =
  | { kind: 'progress'; ratio: number | null }
  | { kind: 'meta'; meta: unknown }
  | { kind: 'other' };

function buildArgs(part: string, id: VideoId, runtimeNode: boolean): string[] {
  return [
    '--ignore-config',
    '--no-playlist',
    '--newline',
    '--progress',
    '--no-mtime',
    '--progress-template',
    'download:VZP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
    '-f',
    'bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio',
    '--match-filters',
    '!is_live & duration <=? 1200',
    '--write-thumbnail',
    '-o',
    `${part}/audio.%(ext)s`,
    '-o',
    `thumbnail:${part}/thumb.%(ext)s`,
    '--print',
    'after_move:VZM %(.{id,title,artist,track,creator,uploader,channel,duration,ext})j',
    ...(runtimeNode ? ['--js-runtimes', 'node'] : []),
    '--',
    canonicalUrl(id),
  ];
}

/** yt-dlp prints "NA" for missing progress fields; total_bytes_estimate may be a float. */
function parseLine(line: string): Parsed {
  if (line.startsWith('VZP ')) {
    const [done, total, estimate] = line.slice(4).split(' ').map(Number);
    const size = Number.isFinite(total) ? total : estimate;
    const ok = done !== undefined && Number.isFinite(done) && size !== undefined && size > 0;
    return { kind: 'progress', ratio: ok ? Math.min(done / size, 1) : null };
  }
  if (line.startsWith('VZM ')) return { kind: 'meta', meta: JSON.parse(line.slice(4)) };
  return { kind: 'other' };
}

function resolveId(input: string): VideoId | null {
  try {
    const parsed = parseYouTubeInput(input);
    return parsed.ok ? parsed.id : null;
  } catch {
    // parseYouTubeInput may still be a placeholder: accept a bare 11-char id.
    return isVideoId(input) ? input : null;
  }
}

/**
 * Live members of a process group. Zombies (stat Z) are already dead and only await reaping;
 * on macOS kill(-pgid, 0) reports ESRCH for them, so ps is the reliable check.
 */
function groupProcesses(pgid: number): string[] {
  const ps = execFileSync('ps', ['-A', '-o', 'pid=,pgid=,stat=,command='], { encoding: 'utf8' });
  return ps
    .split('\n')
    .map((row) => row.trim())
    .filter((row) => {
      const [, group, stat] = row.split(/\s+/);
      return Number(group) === pgid && stat !== undefined && !stat.startsWith('Z');
    });
}

function signalGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch (error) {
    log(`${signal} -> group ${pgid}: ${(error as Error).message}`);
  }
}

let t0 = performance.now();
const elapsed = (): number => Math.round(performance.now() - t0);
const log = (message: string): void =>
  console.log(`[${String(elapsed()).padStart(6)} ms] ${message}`);

async function killGroup(pgid: number, closed: Promise<unknown>): Promise<void> {
  log(`group ${pgid} before SIGTERM:\n  ${groupProcesses(pgid).join('\n  ')}`);
  const sentAt = elapsed();
  signalGroup(pgid, 'SIGTERM');
  while (groupProcesses(pgid).length > 0 && elapsed() - sentAt < KILL_GRACE_MS) {
    await delay(POLL_MS);
  }
  if (groupProcesses(pgid).length > 0) {
    log(`group still alive ${KILL_GRACE_MS} ms after SIGTERM: SIGKILL`);
    signalGroup(pgid, 'SIGKILL');
  } else {
    log(`group gone ${elapsed() - sentAt} ms after SIGTERM`);
  }
  await closed;
  const left = groupProcesses(pgid);
  log(
    left.length === 0
      ? `KILL VERDICT: OK, no live process left in group ${pgid}`
      : `KILL VERDICT: FAIL, still running:\n  ${left.join('\n  ')}`,
  );
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'kill-after-ms': { type: 'string' }, runtime: { type: 'string' } },
  });
  const id = resolveId(positionals[0] ?? '');
  const killAfterMs =
    values['kill-after-ms'] === undefined ? null : Number(values['kill-after-ms']);
  const badKill = killAfterMs !== null && !(killAfterMs >= 0);
  if (id === null || badKill || (values.runtime !== undefined && values.runtime !== 'node')) {
    console.error(
      'usage: node spikes/ytdlp.node.ts <videoId|url> [--kill-after-ms N] [--runtime node]',
    );
    return 2;
  }

  const part = mkdtempSync(join(tmpdir(), 'vz-ytdlp-spike-'));
  const args = buildArgs(part, id, values.runtime === 'node');
  console.log(`argv: ${JSON.stringify(['yt-dlp', ...args])}`);

  const marks: Record<string, number> = {};
  const mark = (name: string): void => {
    marks[name] ??= elapsed();
  };
  const vzpCount: Record<Stream, number> = { stdout: 0, stderr: 0 };
  const ratios: (number | null)[] = [];
  let meta: unknown = null;
  let lastError: string | null = null;

  t0 = performance.now();
  const child = spawn('yt-dlp', args, { shell: false, detached: true });
  child.on('error', (error) => log(`spawn error: ${error.message}`));
  const onLine = (stream: Stream, line: string): void => {
    mark('first output');
    const parsed = parseLine(line);
    if (parsed.kind === 'progress') {
      mark('first VZP');
      marks['last VZP'] = elapsed();
      vzpCount[stream] += 1;
      ratios.push(parsed.ratio);
      return;
    }
    if (parsed.kind === 'meta') {
      mark('VZM');
      meta = parsed.meta;
      log(`[${stream}] VZM line parsed`);
      return;
    }
    if (line.startsWith('ERROR:')) lastError = line;
    log(`[${stream}] ${line}`);
  };
  createInterface({ input: child.stdout }).on('line', (line) => onLine('stdout', line));
  createInterface({ input: child.stderr }).on('line', (line) => onLine('stderr', line));

  // 'close' fires once the child is reaped and its stdio pipes are closed.
  const closed = new Promise<[number | null, NodeJS.Signals | null]>((resolve) =>
    child.on('close', (c, s) => resolve([c, s])),
  );
  // detached: true makes yt-dlp a group leader: its pid is the group id, deno/node children included.
  const pgid = child.pid;
  let killing: Promise<void> | undefined;
  const killTimer =
    killAfterMs !== null && pgid !== undefined
      ? setTimeout(() => {
          killing = killGroup(pgid, closed);
        }, killAfterMs)
      : undefined;
  child.on('exit', () => {
    mark('exit');
    clearTimeout(killTimer);
  });
  const [code, signal] = await closed;
  await killing;

  console.log('\n--- timeline (ms since spawn) ---');
  for (const [name, ms] of Object.entries(marks)) console.log(`${name.padEnd(13)} ${ms}`);
  console.log(`exit code ${code} signal ${signal}`);
  console.log('\n--- VZP ---');
  console.log(`lines: stdout=${vzpCount.stdout} stderr=${vzpCount.stderr}`);
  console.log(
    `ratios: first=${ratios[0]} last=${ratios.at(-1)} null=${ratios.filter((r) => r === null).length}`,
  );
  console.log('\n--- meta (VZM) ---');
  console.log(JSON.stringify(meta, null, 2));
  console.log(`\n--- files in ${part} ---`);
  for (const name of readdirSync(part))
    console.log(`${name}  ${statSync(join(part, name)).size} B`);
  if (code !== 0) console.log(`\nlast ERROR line: ${lastError}`);

  rmSync(part, { recursive: true, force: true });
  return code ?? 1;
}

process.exitCode = await main();
