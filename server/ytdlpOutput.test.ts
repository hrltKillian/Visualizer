import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../shared/errors.ts';
import { classifyFailure, parseLine } from './ytdlpOutput.ts';

const fixture = (name: string): string[] =>
  readFileSync(new URL(`fixtures/${name}.txt`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean);

describe('parseLine: progress', () => {
  it.each([
    ['VZP 2500 10000 NA', 0.25],
    ['VZP 2500 NA 10000.0', 0.25],
    ['VZP 2500 10000 20000', 0.25],
    ['VZP 0 4096 NA', 0],
    ['VZP 12000 10000 NA', 1],
    ['VZP NA 10000 NA', null],
    ['VZP 100 NA NA', null],
    ['VZP 100 0 NA', null],
    ['VZP 100', null],
  ])('%s → %s', (line, ratio) => {
    expect(parseLine(line)).toEqual({ kind: 'progress', ratio });
  });
});

describe('parseLine: metadata', () => {
  const line = (fields: object): string => `VZM ${JSON.stringify(fields)}`;
  const BASE = { id: 'dQw4w9WgXcQ', duration: 213, ext: 'webm' };

  it('prefers artist then creator, channel then uploader', () => {
    expect(
      parseLine(
        line({ ...BASE, title: 'T', artist: 'A', creator: 'C', channel: 'Ch', uploader: 'U' }),
      ),
    ).toEqual({
      kind: 'meta',
      meta: { ...BASE, title: 'T', artist: 'A', channel: 'Ch' },
    });
    expect(parseLine(line({ ...BASE, title: 'T', creator: 'C', uploader: 'U' }))).toEqual({
      kind: 'meta',
      meta: { ...BASE, title: 'T', artist: 'C', channel: 'U' },
    });
  });

  it('defaults missing fields (yt-dlp omits them) to null, the title to the id', () => {
    expect(parseLine(line(BASE))).toEqual({
      kind: 'meta',
      meta: { ...BASE, title: BASE.id, artist: null, channel: null },
    });
  });

  it('rejects broken or unsafe metadata', () => {
    expect(parseLine('VZM {"id": ')).toBeNull();
    expect(parseLine('VZM null')).toBeNull();
    expect(parseLine(line({ ...BASE, duration: undefined }))).toBeNull();
    expect(parseLine(line({ ...BASE, ext: '../x' }))).toBeNull();
  });

  it('ignores every other line, whichever stream it came from', () => {
    expect(parseLine('[youtube] Extracting URL: https://www.youtube.com/watch?v=x')).toBeNull();
    expect(parseLine(fixture('no-js-runtime')[0] ?? '')).toBeNull();
    expect(parseLine(' VZP 1 2 3')).toBeNull();
  });
});

describe('classifyFailure', () => {
  it.each<[string, ErrorCode]>([
    ['private', 'VIDEO_PRIVATE'],
    ['bot-check', 'BOT_CHECK'],
    ['rate-limited', 'BOT_CHECK'],
    ['captcha', 'BOT_CHECK'],
    ['http-429', 'BOT_CHECK'],
    ['live-ended', 'VIDEO_UNAVAILABLE'],
    ['unavailable', 'VIDEO_UNAVAILABLE'],
    ['age-restricted', 'AGE_RESTRICTED'],
    ['no-js-runtime', 'JS_RUNTIME_MISSING'],
  ])('fixture %s → %s, with the ERROR line as detail', (name, code) => {
    const stderr = fixture(name);
    const error = classifyFailure({ exitCode: 1, stderr });
    expect(error.code).toBe(code);
    expect(error.detail).toBe(stderr.at(-1));
  });

  it('accepts a straight apostrophe in the bot check', () => {
    const stderr = ["ERROR: [youtube] x: Sign in to confirm you're not a bot."];
    expect(classifyFailure({ exitCode: 1, stderr }).code).toBe('BOT_CHECK');
  });

  it('matches ERROR lines only: a SABR warning does not hide the real error', () => {
    const stderr = [
      'WARNING: [youtube] x: YouTube is forcing SABR streaming for this client.',
      ...fixture('unavailable'),
    ];
    expect(classifyFailure({ exitCode: 1, stderr }).code).toBe('VIDEO_UNAVAILABLE');
  });

  it.each<[string, ErrorCode]>([
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', 'YT_BLOCKED'],
    ['ERROR: [youtube] x: Requested format is not available.', 'YTDLP_OUTDATED'],
    ['ERROR: [youtube] x: nsig extraction failed', 'YTDLP_OUTDATED'],
    [
      'ERROR: [youtube] x: Unable to download API page: <urlopen error [Errno 8] nodename nor servname provided, or not known>',
      'NETWORK',
    ],
    ['ERROR: [youtube] x: This video has been removed by the uploader', 'VIDEO_UNAVAILABLE'],
    ['ERROR: something new', 'UNKNOWN'],
  ])('%s → %s', (line, code) => {
    expect(classifyFailure({ exitCode: 1, stderr: [line] })).toEqual({ code, detail: line });
  });

  it('age wins over the generic "not available"', () => {
    const stderr = [...fixture('live-ended'), ...fixture('age-restricted')];
    expect(classifyFailure({ exitCode: 1, stderr }).code).toBe('AGE_RESTRICTED');
  });

  it('spawn ENOENT → YTDLP_MISSING; another spawn error → UNKNOWN', () => {
    const enoent = Object.assign(new Error('spawn yt-dlp ENOENT'), { code: 'ENOENT' });
    expect(classifyFailure({ exitCode: -2, stderr: [], spawnError: enoent })).toEqual({
      code: 'YTDLP_MISSING',
      detail: 'spawn yt-dlp ENOENT',
    });
    const eacces = Object.assign(new Error('spawn yt-dlp EACCES'), { code: 'EACCES' });
    expect(classifyFailure({ exitCode: -13, stderr: [], spawnError: eacces }).code).toBe('UNKNOWN');
  });

  it('exit 101 (break-match-filters) and exit 0 without VZM → TOO_LONG_OR_LIVE', () => {
    expect(classifyFailure({ exitCode: 101, stderr: [] })).toEqual({ code: 'TOO_LONG_OR_LIVE' });
    expect(classifyFailure({ exitCode: 0, stderr: [] })).toEqual({ code: 'TOO_LONG_OR_LIVE' });
  });

  it('a silent failure is UNKNOWN with the last stderr line', () => {
    expect(classifyFailure({ exitCode: 2, stderr: ['Usage: yt-dlp [OPTIONS]'] })).toEqual({
      code: 'UNKNOWN',
      detail: 'Usage: yt-dlp [OPTIONS]',
    });
    expect(classifyFailure({ exitCode: null, stderr: [] })).toEqual({ code: 'UNKNOWN' });
  });
});
