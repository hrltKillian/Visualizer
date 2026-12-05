import { describe, expect, it } from 'vitest';
import type { VideoId } from '../shared/youtube.ts';
import { buildArgs } from './ytdlpArgs.ts';

const ID = '-dQw4w9WgXc' as VideoId;
const PART = '/cache/tracks/-dQw4w9WgXc.part';
const DEFAULTS = { jsRuntimeNode: false, configPath: null };

describe('buildArgs', () => {
  it('matches the planned argv', () => {
    expect(buildArgs(PART, ID, DEFAULTS)).toMatchInlineSnapshot(`
      [
        "--ignore-config",
        "--no-playlist",
        "--newline",
        "--progress",
        "--no-mtime",
        "--progress-template",
        "download:VZP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
        "-f",
        "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio",
        "--break-match-filters",
        "!is_live & duration <=? 1200",
        "--write-thumbnail",
        "-o",
        "/cache/tracks/-dQw4w9WgXc.part/audio.%(ext)s",
        "-o",
        "thumbnail:/cache/tracks/-dQw4w9WgXc.part/thumb.%(ext)s",
        "--print",
        "after_move:VZM %(.{id,title,artist,track,creator,uploader,channel,duration,ext})j",
        "--",
        "https://www.youtube.com/watch?v=-dQw4w9WgXc",
      ]
    `);
  });

  it("ends with '--' then the canonical URL, so an id starting with '-' is never an option", () => {
    const args = buildArgs(PART, ID, DEFAULTS);
    expect(args.slice(-2)).toEqual(['--', 'https://www.youtube.com/watch?v=-dQw4w9WgXc']);
    expect(args.filter((arg) => arg === '--')).toHaveLength(1);
    expect(args.filter((arg) => arg.includes(ID))).toEqual([
      `${PART}/audio.%(ext)s`,
      `thumbnail:${PART}/thumb.%(ext)s`,
      'https://www.youtube.com/watch?v=-dQw4w9WgXc',
    ]);
  });

  it('re-enables progress and prints single-line JSON', () => {
    const args = buildArgs(PART, ID, DEFAULTS);
    expect(args).toContain('--progress');
    const print = args[args.indexOf('--print') + 1];
    expect(print).toMatch(/\)j$/);
    expect(print).not.toContain('#j');
  });

  it('passes --config-locations only when configured, right after --ignore-config', () => {
    expect(buildArgs(PART, ID, DEFAULTS)).not.toContain('--config-locations');
    const args = buildArgs(PART, ID, { ...DEFAULTS, configPath: '/home/me/yt-dlp.conf' });
    expect(args.slice(0, 3)).toEqual([
      '--ignore-config',
      '--config-locations',
      '/home/me/yt-dlp.conf',
    ]);
  });

  it('adds --js-runtimes node only when asked', () => {
    expect(buildArgs(PART, ID, DEFAULTS)).not.toContain('--js-runtimes');
    const args = buildArgs(PART, ID, { ...DEFAULTS, jsRuntimeNode: true });
    expect(args.slice(-4)).toEqual([
      '--js-runtimes',
      'node',
      '--',
      'https://www.youtube.com/watch?v=-dQw4w9WgXc',
    ]);
  });

  it("doubles a literal '%' in the cache path (output-template syntax)", () => {
    const args = buildArgs('/tmp/100%/x.part', ID, DEFAULTS);
    expect(args).toContain('/tmp/100%%/x.part/audio.%(ext)s');
  });
});
