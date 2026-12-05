// Disk cache of downloaded tracks: <root>/tracks/<id>/{audio.<ext>, thumb.<ext>, meta.json}.
// meta.json files are the only index. Nothing touches the disk before the first call.
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TrackMeta } from '../shared/api.ts';
import { isVideoId, type VideoId } from '../shared/youtube.ts';
import type { DownloadMeta } from './ytdlpOutput.ts';

const META_FILE = 'meta.json';
const PART_SUFFIX = '.part';
/** `<id>.<pid>.part`: each server process downloads into its own folders. */
const PART_RE = /\.(\d+)\.part$/;

const MIME: Readonly<Record<string, string>> = {
  webm: 'audio/webm',
  m4a: 'audio/mp4',
  opus: 'audio/ogg',
  mp3: 'audio/mpeg',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

/** Content type of a cached audio or thumbnail file, from its extension. */
export function mimeOf(ext: string): string {
  return MIME[ext] ?? 'application/octet-stream';
}

export interface CachedFile {
  path: string;
  bytes: number;
  mime: string;
}

export type EvictionEntry = Pick<TrackMeta, 'id' | 'bytes' | 'lastPlayedAt'>;

/** Ids to delete so the total fits `capBytes`: least recently played first, never `keepId`. */
export function planEviction(
  entries: readonly EvictionEntry[],
  capBytes: number,
  keepId: VideoId,
): VideoId[] {
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const evicted: VideoId[] = [];
  const oldestFirst = entries
    .filter((entry) => entry.id !== keepId)
    .sort((a, b) => a.lastPlayedAt - b.lastPlayedAt);
  for (const entry of oldestFirst) {
    if (total <= capBytes) break;
    evicted.push(entry.id);
    total -= entry.bytes;
  }
  return evicted;
}

export interface Cache {
  /** An empty <id>.part/ folder for yt-dlp to write into. */
  preparePart(id: VideoId): Promise<string>;
  removePart(id: VideoId): Promise<void>;
  /** Writes meta.json into the part folder, then renames the folder into place (atomic). */
  commit(id: VideoId, meta: DownloadMeta): Promise<TrackMeta>;
  /** Every entry, most recently played first. */
  list(): Promise<TrackMeta[]>;
  /** Marks the entry as played now; null when absent. */
  touch(id: VideoId): Promise<TrackMeta | null>;
  file(id: VideoId, stem: 'audio' | 'thumb'): Promise<CachedFile | null>;
  /** False when there was no such entry. */
  remove(id: VideoId): Promise<boolean>;
  /** Evicts least recently played entries (never `keepId`) until the cache fits its cap. */
  enforceCap(keepId: VideoId): Promise<void>;
}

export function createCache(root: string, capBytes: number, now: () => number = Date.now): Cache {
  const tracks = join(root, 'tracks');
  const entryDir = (id: VideoId): string => join(tracks, id);
  const partDir = (id: VideoId): string => join(tracks, `${id}.${process.pid}${PART_SUFFIX}`);
  // The folder may be deleted while the server runs (README: always safe): read it as empty.
  const names = (): Promise<string[]> =>
    readdir(tracks).catch((error: NodeJS.ErrnoException) =>
      error.code === 'ENOENT' ? [] : Promise.reject(error),
    );

  // First use: create the folder and drop the .part folders a previous run left behind (not those
  // of another live server sharing the cache, such as `pnpm preview` beside `pnpm dev`).
  let ready: Promise<void> | null = null;
  const init = async (): Promise<void> => {
    await mkdir(tracks, { recursive: true });
    const stale = (await names()).filter(isStalePart);
    await Promise.all(
      stale.map((name) => rm(join(tracks, name), { recursive: true, force: true })),
    );
  };
  const whenReady = (): Promise<void> => {
    ready ??= init().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    return ready;
  };

  const read = async (id: VideoId): Promise<TrackMeta | null> => {
    try {
      const meta = JSON.parse(await readFile(join(entryDir(id), META_FILE), 'utf8')) as TrackMeta;
      return meta.id === id && typeof meta.lastPlayedAt === 'number' ? meta : null;
    } catch {
      return null;
    }
  };

  const list = async (): Promise<TrackMeta[]> => {
    await whenReady();
    const ids = (await names()).filter(isVideoId);
    const metas = await Promise.all(ids.map(read));
    return metas
      .filter((meta): meta is TrackMeta => meta !== null)
      .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
  };

  const remove = async (id: VideoId): Promise<boolean> => {
    await whenReady();
    const existed = (await read(id)) !== null;
    await rm(entryDir(id), { recursive: true, force: true });
    return existed;
  };

  return {
    async preparePart(id) {
      await whenReady();
      const part = partDir(id);
      await rm(part, { recursive: true, force: true });
      // Recursive: recreates tracks/ when the cache folder was deleted meanwhile.
      await mkdir(part, { recursive: true });
      return part;
    },

    async removePart(id) {
      await rm(partDir(id), { recursive: true, force: true });
    },

    async commit(id, meta) {
      const part = partDir(id);
      const audio = `audio.${meta.ext}`;
      const thumb = findStem(await readdir(part), 'thumb');
      const sizes = await Promise.all(
        [audio, thumb].flatMap((name) => (name ? [stat(join(part, name))] : [])),
      );
      const addedAt = now();
      const track: TrackMeta = {
        id,
        title: meta.title,
        artist: meta.artist,
        channel: meta.channel,
        duration: meta.duration,
        audioMime: mimeOf(meta.ext),
        bytes: sizes.reduce((sum, size) => sum + size.size, 0),
        hasThumbnail: thumb !== undefined,
        addedAt,
        lastPlayedAt: addedAt,
      };
      await writeFile(join(part, META_FILE), JSON.stringify(track));
      await rm(entryDir(id), { recursive: true, force: true });
      await rename(part, entryDir(id));
      return track;
    },

    list,

    async touch(id) {
      await whenReady();
      const meta = await read(id);
      if (meta === null) return null;
      const touched = { ...meta, lastPlayedAt: now() };
      // Write then rename: a concurrent list() never reads a half-written file. A temp name per
      // call: two touches of one id (two tabs) must not rename each other's file.
      const tmp = join(entryDir(id), `${META_FILE}.${randomUUID()}.tmp`);
      await writeFile(tmp, JSON.stringify(touched));
      await rename(tmp, join(entryDir(id), META_FILE));
      return touched;
    },

    async file(id, stem) {
      await whenReady();
      const dir = entryDir(id);
      const name = findStem(await readdir(dir).catch(() => []), stem);
      if (name === undefined) return null;
      const { size } = await stat(join(dir, name));
      return { path: join(dir, name), bytes: size, mime: mimeOf(name.slice(stem.length + 1)) };
    },

    remove,

    async enforceCap(keepId) {
      for (const id of planEviction(await list(), capBytes, keepId)) await remove(id);
    },
  };
}

/** A part folder left by a dead process (or by a build before folders carried the pid). */
function isStalePart(name: string): boolean {
  if (!name.endsWith(PART_SUFFIX)) return false;
  const pid = Number(PART_RE.exec(name)?.[1] ?? Number.NaN);
  if (!Number.isInteger(pid) || pid === process.pid) return !Number.isInteger(pid);
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // EPERM: alive, owned by someone else.
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** `<stem>.<ext>` among `names` (not yt-dlp's `.part`/`.ytdl` leftovers, which have two dots). */
function findStem(names: readonly string[], stem: string): string | undefined {
  const pattern = new RegExp(`^${stem}\\.[a-z0-9]+$`);
  return names.find((name) => pattern.test(name));
}
