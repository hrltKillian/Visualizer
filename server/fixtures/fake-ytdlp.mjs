#!/usr/bin/env node
// Fake yt-dlp for the HTTP integration test. The behaviour is chosen by the video id's prefix:
// slow… downloads in steps then prints VZM; priv… fails as a private video; long… exits 101
// (break-match-filters); hang… starts a child in its process group and never finishes (and
// ignores SIGTERM when the id contains TERMoff).
// FAKE_YTDLP_LOG (optional): a file where every run appends "<id> <pid> [<child pid>]".
// process.exitCode, never process.exit(): pipes are asynchronous on macOS, output would be cut.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const id = args.includes('--version') ? null : new URL(args.at(-1)).searchParams.get('v');
const log = (...fields) => {
  if (process.env.FAKE_YTDLP_LOG)
    appendFileSync(process.env.FAKE_YTDLP_LOG, `${fields.join(' ')}\n`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (id === null) {
  console.log('2026.11.23-fake');
} else if (id.startsWith('slow')) {
  const part = dirname(args[args.indexOf('-o') + 1]);
  log(id, process.pid);
  await sleep(50); // extraction: nothing printed (--print implies --quiet)
  for (const done of [0, 2500, 5000, 7500, 10000]) {
    // The total is unknown (NA): the ratio comes from the estimate; one line goes to stderr.
    const stream = done === 5000 ? process.stderr : process.stdout;
    stream.write(`VZP ${done} NA 10000.0\n`);
    await sleep(40);
  }
  writeFileSync(join(part, 'audio.webm'), Buffer.alloc(10000, 1));
  writeFileSync(join(part, 'thumb.webp'), Buffer.alloc(100, 2));
  const meta = {
    id,
    title: `Title ${id}`,
    creator: 'Creator',
    uploader: 'Uploader',
    duration: 123,
    ext: 'webm',
  };
  console.log(`VZM ${JSON.stringify(meta)}`);
} else if (id.startsWith('priv')) {
  process.stderr.write(readFileSync(new URL('private.txt', import.meta.url), 'utf8'));
  process.exitCode = 1;
} else if (id.startsWith('long')) {
  process.exitCode = 101;
} else if (id.startsWith('hang')) {
  if (id.includes('TERMoff')) process.on('SIGTERM', () => {});
  // Inherits the process group, like yt-dlp's Deno solver.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  log(id, process.pid, child.pid);
  console.log('VZP 100 10000 NA');
  setInterval(() => {}, 1000);
} else {
  process.stderr.write(`ERROR: [youtube] ${id}: unknown fake behaviour\n`);
  process.exitCode = 1;
}
