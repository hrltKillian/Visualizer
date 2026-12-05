// HTTP integration: the real router, jobs and cache on a temp folder, with a fake yt-dlp
// (fixtures/fake-ytdlp.mjs) whose behaviour is chosen by the video id.
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HealthResponse, LoadTrackEvent, TrackMeta } from '../shared/api.ts';
import type { ServerConfig } from './config.ts';
import { createLocalApi, type LocalApi } from './plugin.ts';

const FAKE_YTDLP = fileURLToPath(new URL('fixtures/fake-ytdlp.mjs', import.meta.url));
const SAME_ORIGIN = { 'Sec-Fetch-Site': 'same-origin' };
/** The server runs in this process: its part folders carry this pid. */
const partOf = (id: string): string => `${id}.${process.pid}.part`;

interface TestServer {
  base: string;
  api: LocalApi;
  close(): Promise<void>;
}

async function startServer(config: ServerConfig): Promise<TestServer> {
  const api = createLocalApi(config);
  const server: Server = createServer((req, res) =>
    api.handle(req, res, () => res.writeHead(418).end('next')),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    api,
    async close() {
      await api.killAll();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const parseEvents = (text: string): LoadTrackEvent[] =>
  text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LoadTrackEvent);

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

describe('local API over HTTP (fake yt-dlp)', () => {
  let root: string;
  let logFile: string;
  let server: TestServer;

  const post = (id: unknown, init: RequestInit = {}) =>
    fetch(`${server.base}/api/tracks`, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
      ...init,
    });
  const load = async (id: string) => parseEvents(await (await post(id)).text());
  const get = (path: string, init: RequestInit = {}) =>
    fetch(`${server.base}${path}`, { headers: SAME_ORIGIN, ...init });
  const runs = async (id: string): Promise<number[][]> =>
    (existsSync(logFile) ? await readFile(logFile, 'utf8') : '')
      .split('\n')
      .filter((line) => line.startsWith(`${id} `))
      .map((line) => line.split(' ').slice(1).map(Number));
  const trackDirs = () => readdir(join(root, 'tracks'));

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vz-api-'));
    logFile = join(root, 'runs.log');
    process.env.FAKE_YTDLP_LOG = logFile;
    server = await startServer({
      ytdlpPath: FAKE_YTDLP,
      cacheDir: root,
      cacheCapBytes: 1e9,
      ytdlpConfig: null,
    });
  });

  afterAll(async () => {
    await server.close();
    delete process.env.FAKE_YTDLP_LOG;
    await rm(root, { recursive: true, force: true });
  });

  it('streams fetching → downloading → progress → done and commits the cache', async () => {
    const res = await post('slowAAAAAAA');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson');
    const events = parseEvents(await res.text());

    expect(events.slice(0, 2)).toEqual([
      { type: 'step', step: 'fetching' },
      { type: 'step', step: 'downloading' },
    ]);
    const ratios = events.flatMap((event) => (event.type === 'progress' ? [event.ratio] : []));
    // One VZP line came on stderr: progress is read from both streams.
    expect(ratios).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const done = events.at(-1);
    expect(done).toMatchObject({
      type: 'done',
      cached: false,
      track: {
        id: 'slowAAAAAAA',
        title: 'Title slowAAAAAAA',
        artist: 'Creator',
        channel: 'Uploader',
        duration: 123,
        audioMime: 'audio/webm',
        bytes: 10100,
        hasThumbnail: true,
      },
    });
    expect(await trackDirs()).toEqual(['slowAAAAAAA']);
    expect((await readdir(join(root, 'tracks', 'slowAAAAAAA'))).sort()).toEqual([
      'audio.webm',
      'meta.json',
      'thumb.webp',
    ]);
  });

  it('answers a second load from the cache, without running yt-dlp', async () => {
    const events = await load('slowAAAAAAA');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'done', cached: true, track: { id: 'slowAAAAAAA' } });
    expect(await runs('slowAAAAAAA')).toHaveLength(1);
  });

  it('downloads again when the audio of a cached entry was purged', async () => {
    const dir = join(root, 'tracks', 'slowAAAAAAA');
    await rm(join(dir, 'audio.webm'));
    const events = await load('slowAAAAAAA');
    expect(events.at(-1)).toMatchObject({ type: 'done', cached: false });
    expect(await runs('slowAAAAAAA')).toHaveLength(2);
    expect(await readdir(dir)).toContain('audio.webm');
  });

  it('shares one child between two concurrent loads of the same id', async () => {
    const [first, second] = await Promise.all([load('slowShared1'), load('slowShared1')]);
    expect(first.at(-1)).toMatchObject({ type: 'done', track: { id: 'slowShared1' } });
    expect(second.at(-1)).toMatchObject({ type: 'done', track: { id: 'slowShared1' } });
    expect(await runs('slowShared1')).toHaveLength(1);
  });

  // hangTERMoff ignores SIGTERM: only the SIGKILL sent 2 s later stops it.
  it.each([
    ['hangAAAAAAA', 'SIGTERM'],
    ['hangTERMoff', 'SIGKILL'],
  ])(
    'client abort mid-stream (%s): kills the process group (%s), removes the .part',
    async (id) => {
      const controller = new AbortController();
      const res = await post(id, { signal: controller.signal });
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let text = '';
      while (!text.includes('"downloading"')) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`stream ended early: ${text}`);
        text += decoder.decode(value);
      }
      const [run] = await runs(id);
      const [pid = 0, childPid = 0] = run ?? [];
      expect(alive(pid) && alive(childPid)).toBe(true);
      expect(await trackDirs()).toContain(partOf(id));

      controller.abort();
      await waitFor(() => !alive(pid) && !alive(childPid));
      await waitFor(async () => !(await trackDirs()).includes(partOf(id)));
      expect(await trackDirs()).not.toContain(id);
    },
  );

  it('streams classified errors and leaves no .part', async () => {
    const privateEvents = await load('privAAAAAAA');
    expect(privateEvents[0]).toEqual({ type: 'step', step: 'fetching' });
    expect(privateEvents.at(-1)).toMatchObject({
      type: 'error',
      error: { code: 'VIDEO_PRIVATE', detail: expect.stringContaining('Private video') },
    });
    expect((await load('longAAAAAAA')).at(-1)).toEqual({
      type: 'error',
      error: { code: 'TOO_LONG_OR_LIVE' },
    });
    expect((await trackDirs()).filter((name) => name.endsWith('.part'))).toEqual([]);
  });

  it('lists the history and reports health', async () => {
    const tracks = (await (await get('/api/tracks')).json()) as TrackMeta[];
    expect(tracks.map((track) => track.id).sort()).toEqual(['slowAAAAAAA', 'slowShared1']);
    const health = (await (await get('/api/health')).json()) as HealthResponse;
    expect(health).toMatchObject({
      ytdlp: { version: '2026.11.23-fake' },
    });
    expect(['deno', 'node']).toContain(health.jsRuntime);
  });

  it('serves the audio and the thumbnail, then deletes the entry', async () => {
    const audio = await get('/api/tracks/slowAAAAAAA/audio');
    expect(audio.status).toBe(200);
    expect(audio.headers.get('content-type')).toBe('audio/webm');
    expect(audio.headers.get('content-length')).toBe('10000');
    expect(audio.headers.get('cache-control')).toBe('private');
    expect((await audio.arrayBuffer()).byteLength).toBe(10000);

    const thumb = await get('/api/tracks/slowAAAAAAA/thumbnail');
    expect(thumb.headers.get('content-type')).toBe('image/webp');
    expect((await thumb.arrayBuffer()).byteLength).toBe(100);

    expect((await get('/api/tracks/slowAAAAAAA', { method: 'DELETE' })).status).toBe(204);
    expect((await get('/api/tracks/slowAAAAAAA', { method: 'DELETE' })).status).toBe(404);
    const gone = await get('/api/tracks/slowAAAAAAA/audio');
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });

  it('refuses foreign origins, bad ids and URLs, and unknown routes', async () => {
    const foreign = await fetch(`${server.base}/api/tracks`, {
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ error: { code: 'FORBIDDEN' } });

    const notJson = await post('slowAAAAAAA', {
      headers: { ...SAME_ORIGIN, 'Content-Type': 'text/plain' },
    });
    expect(notJson.status).toBe(403);

    for (const id of ['https://www.youtube.com/watch?v=slowAAAAAAA', '--exec=rm', 42]) {
      const res = await post(id);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { code: 'INVALID_URL' } });
    }
    expect((await get('/api/tracks/-not-an-id/audio')).status).toBe(400);
    expect((await get('/api/nope')).status).toBe(404);
    expect(
      (
        await get('/api/health', {
          method: 'POST',
          headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
        })
      ).status,
    ).toBe(405);
    const page = await get('/index.html');
    expect([page.status, await page.text()]).toEqual([418, 'next']);
  });
});

describe('local API without yt-dlp', () => {
  it('reports YTDLP_MISSING in health and in the stream', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vz-api-'));
    const server = await startServer({
      ytdlpPath: join(root, 'no-yt-dlp'),
      cacheDir: root,
      cacheCapBytes: 1e9,
      ytdlpConfig: null,
    });
    try {
      const url = `${server.base}/api/health`;
      const health = (await (await fetch(url, { headers: SAME_ORIGIN })).json()) as HealthResponse;
      expect(health.ytdlp).toBeNull();
      const res = await fetch(`${server.base}/api/tracks`, {
        method: 'POST',
        headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'dQw4w9WgXcQ' }),
      });
      expect(parseEvents(await res.text()).at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'YTDLP_MISSING' },
      });
    } finally {
      await server.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
