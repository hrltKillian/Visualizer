import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VideoId } from '../shared/youtube.ts';
import { createCache, type EvictionEntry, planEviction } from './cache.ts';

const id = (n: number): VideoId => `track${String(n).padStart(6, '0')}` as VideoId;
const entry = (n: number, bytes: number, lastPlayedAt: number): EvictionEntry => ({
  id: id(n),
  bytes,
  lastPlayedAt,
});

describe('planEviction', () => {
  const ENTRIES = [entry(1, 400, 30), entry(2, 300, 10), entry(3, 200, 20), entry(4, 100, 40)];

  it('evicts nothing under the cap', () => {
    expect(planEviction(ENTRIES, 1000, id(4))).toEqual([]);
  });

  it('evicts the least recently played first, until the total fits', () => {
    expect(planEviction(ENTRIES, 600, id(4))).toEqual([id(2), id(3)]);
    expect(planEviction(ENTRIES, 999, id(4))).toEqual([id(2)]);
  });

  it('never evicts keepId, even when it alone exceeds the cap', () => {
    expect(planEviction(ENTRIES, 600, id(2))).toEqual([id(3), id(1)]);
    expect(planEviction([entry(1, 5000, 0)], 1000, id(1))).toEqual([]);
  });
});

describe('createCache', () => {
  let root: string;
  let clock = 1000;
  const meta = { title: 'T', artist: null, channel: 'C', duration: 100, ext: 'webm' };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'vz-cache-'));
    clock = 1000;
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const download = async (cache: ReturnType<typeof createCache>, n: number, bytes: number) => {
    const part = await cache.preparePart(id(n));
    await writeFile(join(part, 'audio.webm'), Buffer.alloc(bytes));
    await writeFile(join(part, 'audio.webm.part'), 'leftover');
    await writeFile(join(part, 'thumb.webp'), Buffer.alloc(10));
    clock += 1;
    return cache.commit(id(n), { ...meta, id: id(n) });
  };

  it('touches nothing on creation, then drops the .part folders of dead processes on first use', async () => {
    const tracks = join(root, 'tracks');
    const legacy = `${id(7)}.part`;
    const dead = `${id(8)}.99999999.part`;
    // Another live server sharing the cache (`pnpm preview` beside `pnpm dev`) keeps its download.
    const live = `${id(9)}.${process.ppid}.part`;
    for (const name of [legacy, dead, live]) await mkdir(join(tracks, name), { recursive: true });
    const cache = createCache(root, 1e9, () => clock);
    expect((await readdir(tracks)).sort()).toEqual([legacy, dead, live].sort());
    expect(await cache.list()).toEqual([]);
    expect(await readdir(tracks)).toEqual([live]);
  });

  it('survives the cache folder being deleted while it runs', async () => {
    const cache = createCache(root, 1e9, () => clock);
    await download(cache, 1, 1000);
    await rm(root, { recursive: true, force: true });
    expect(await cache.list()).toEqual([]);
    expect(await cache.touch(id(1))).toBeNull();
    await download(cache, 2, 1000);
    expect((await cache.list()).map((track) => track.id)).toEqual([id(2)]);
  });

  it('lets concurrent touches of one entry all succeed', async () => {
    const cache = createCache(root, 1e9, () => clock);
    await download(cache, 1, 1000);
    const touches = await Promise.allSettled(Array.from({ length: 8 }, () => cache.touch(id(1))));
    expect(touches.every((touch) => touch.status === 'fulfilled' && touch.value !== null)).toBe(
      true,
    );
    expect(await readdir(join(root, 'tracks', id(1)))).not.toContain(
      expect.stringMatching(/\.tmp$/),
    );
  });

  it('commits atomically and lists by lastPlayedAt, most recent first', async () => {
    const cache = createCache(root, 1e9, () => clock);
    const first = await download(cache, 1, 1000);
    expect(first).toEqual({
      id: id(1),
      title: 'T',
      artist: null,
      channel: 'C',
      duration: 100,
      audioMime: 'audio/webm',
      bytes: 1010,
      hasThumbnail: true,
      addedAt: 1001,
      lastPlayedAt: 1001,
    });
    await download(cache, 2, 1000);
    expect(await readdir(join(root, 'tracks'))).toEqual([id(1), id(2)]);
    expect((await cache.list()).map((track) => track.id)).toEqual([id(2), id(1)]);

    clock = 5000;
    expect((await cache.touch(id(1)))?.lastPlayedAt).toBe(5000);
    expect((await cache.list()).map((track) => track.id)).toEqual([id(1), id(2)]);
    expect(await cache.touch(id(7))).toBeNull();
  });

  it('serves files by stem with their content type, ignoring yt-dlp leftovers', async () => {
    const cache = createCache(root, 1e9, () => clock);
    await download(cache, 1, 1000);
    expect(await cache.file(id(1), 'audio')).toEqual({
      path: join(root, 'tracks', id(1), 'audio.webm'),
      bytes: 1000,
      mime: 'audio/webm',
    });
    expect((await cache.file(id(1), 'thumb'))?.mime).toBe('image/webp');
    expect(await cache.file(id(2), 'audio')).toBeNull();
  });

  it('removes entries and enforces the cap, keeping the new track', async () => {
    const cache = createCache(root, 2500, () => clock);
    await download(cache, 1, 1000);
    await download(cache, 2, 1000);
    await download(cache, 3, 1000);
    await cache.enforceCap(id(3));
    expect((await cache.list()).map((track) => track.id)).toEqual([id(3), id(2)]);
    expect(await cache.remove(id(2))).toBe(true);
    expect(await cache.remove(id(2))).toBe(false);
    expect((await cache.list()).map((track) => track.id)).toEqual([id(3)]);
  });
});
