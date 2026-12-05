import { describe, expect, it } from 'vitest';
import type { ParseFailure, VideoId } from './youtube.ts';
import { canonicalUrl, isVideoId, parseYouTubeInput } from './youtube.ts';

const ID = 'dQw4w9WgXcQ';
const DASH_ID = '-abcdefghij';
const UNDERSCORE_ID = '_abcdefghij';

// Plain ids in the table: the brand only exists at compile time.
type Expected = { ok: true; id: string; start?: number } | { ok: false; reason: ParseFailure };

const ok = (id: string, start?: number): Expected =>
  start === undefined ? { ok: true, id } : { ok: true, id, start };
const fail = (reason: ParseFailure): Expected => ({ ok: false, reason });

const CASES: ReadonlyArray<readonly [string, Expected]> = [
  // Bare ids and whitespace
  [ID, ok(ID)],
  [`  ${ID}\n`, ok(ID)],
  [DASH_ID, ok(DASH_ID)],
  ['', fail('empty')],
  ['  \t\n ', fail('empty')],
  // watch?v= on every host form
  [`https://www.youtube.com/watch?v=${ID}`, ok(ID)],
  [`http://youtube.com/watch?v=${ID}`, ok(ID)],
  [`www.youtube.com/watch?v=${ID}`, ok(ID)],
  [`youtube.com/watch?v=${ID}`, ok(ID)],
  [`  HTTPS://WWW.YouTube.COM/watch?v=${ID}  `, ok(ID)],
  [`https://m.youtube.com/watch?v=${ID}&feature=share`, ok(ID)],
  [`https://music.youtube.com/watch?v=${ID}&list=RDAMVM${ID}`, ok(ID)],
  [`https://www.youtube.com/watch?v=${ID}&list=PLx0sYbCqOb8&index=3&pp=iAQB`, ok(ID)],
  [`https://www.youtube.com/watch?app=desktop&v=${ID}`, ok(ID)],
  [`https://www.youtube.com/watch?v=${UNDERSCORE_ID}`, ok(UNDERSCORE_ID)],
  // Path forms
  [`https://youtu.be/${ID}`, ok(ID)],
  [`youtu.be/${ID}?si=AbCdEf123`, ok(ID)],
  [`https://youtu.be/${DASH_ID}/`, ok(DASH_ID)],
  [`https://www.youtube.com/shorts/${ID}`, ok(ID)],
  [`youtube.com/shorts/${ID}/?feature=share`, ok(ID)],
  [`https://www.youtube.com/embed/${ID}/extra`, ok(ID)],
  [`https://www.youtube-nocookie.com/embed/${ID}`, ok(ID)],
  [`youtube-nocookie.com/embed/${ID}`, ok(ID)],
  [`https://www.youtube.com/live/${ID}?si=xyz`, ok(ID)],
  [`https://www.youtube.com/v/${ID}`, ok(ID)],
  [`https://www.youtube.com/e/${ID}`, ok(ID)],
  // Start times
  [`https://youtu.be/${ID}?t=90`, ok(ID, 90)],
  [`https://www.youtube.com/watch?v=${ID}&t=90s`, ok(ID, 90)],
  [`https://www.youtube.com/watch?v=${ID}&t=1m30s`, ok(ID, 90)],
  [`https://www.youtube.com/watch?v=${ID}&t=1h2m3s`, ok(ID, 3723)],
  [`https://www.youtube.com/watch?v=${ID}&t=2m`, ok(ID, 120)],
  [`https://www.youtube.com/embed/${ID}?start=45`, ok(ID, 45)],
  [`https://www.youtube.com/watch?v=${ID}#t=1m30s`, ok(ID, 90)],
  [`https://www.youtube.com/watch?v=${ID}&t=0`, ok(ID)],
  [`https://www.youtube.com/watch?v=${ID}&t=abc`, ok(ID)],
  [`https://www.youtube.com/watch?v=${ID}&t=-5`, ok(ID)],
  [`https://www.youtube.com/watch?v=${ID}&t=`, ok(ID)],
  [`https://www.youtube.com/watch?v=${ID}&t=99999999999999999999`, ok(ID)],
  // Playlists and missing or invalid ids
  ['https://www.youtube.com/playlist?list=PLx0sYbCqOb8', fail('playlist-only')],
  ['https://www.youtube.com/watch?list=PLx0sYbCqOb8', fail('playlist-only')],
  ['https://www.youtube.com/', fail('no-video-id')],
  ['https://youtu.be/', fail('no-video-id')],
  ['https://www.youtube.com/watch?v=short', fail('no-video-id')],
  [`https://www.youtube.com/watch?v=${ID}Q`, fail('no-video-id')],
  ['https://www.youtube.com/@someone', fail('no-video-id')],
  // Not YouTube, or not a URL at all
  [`${ID}Q`, fail('not-youtube')],
  ['https://vimeo.com/76979871', fail('not-youtube')],
  [`https://youtube.com.evil.com/watch?v=${ID}`, fail('not-youtube')],
  [`https://youtube.com@evil.com/watch?v=${ID}`, fail('not-youtube')],
  [`ftp://youtube.com/watch?v=${ID}`, fail('not-youtube')],
  ['javascript:alert(1)', fail('not-youtube')],
  ['hello world', fail('not-youtube')],
  ['http://[::1', fail('not-youtube')],
  ['%%%', fail('not-youtube')],
];

describe('parseYouTubeInput', () => {
  it.each(CASES)('parses %j', (input, expected) => {
    expect(parseYouTubeInput(input)).toStrictEqual(expected);
  });

  it('round-trips the canonical URL', () => {
    expect(parseYouTubeInput(canonicalUrl(ID as VideoId))).toStrictEqual(ok(ID));
  });
});

describe('isVideoId', () => {
  it.each([ID, DASH_ID, UNDERSCORE_ID])('accepts %j', (value) => {
    expect(isVideoId(value)).toBe(true);
  });

  it.each(['', 'dQw4w9WgXc', `${ID}Q`, 'dQw4w9WgXc!', ` ${ID}`, 'dQw4w9WgXc/'])(
    'rejects %j',
    (value) => {
      expect(isVideoId(value)).toBe(false);
    },
  );
});

describe('canonicalUrl', () => {
  it('rebuilds the www.youtube.com watch URL', () => {
    expect(canonicalUrl(ID as VideoId)).toBe(`https://www.youtube.com/watch?v=${ID}`);
  });
});
