import { describe, expect, it } from 'vitest';
import type { BackendState } from '../app/types.ts';
import { pasteDecision } from './pasteLink.ts';

const HEALTHY: BackendState = {
  status: 'up',
  health: {
    ytdlp: { version: '2026.11.23' },
    jsRuntime: 'deno',
  },
};
const NO_YTDLP: BackendState = {
  status: 'up',
  health: { ...HEALTHY.health, ytdlp: null, jsRuntime: 'node' },
};
const LINK = 'https://youtu.be/dQw4w9WgXcQ?t=42';
const PLAYLIST = 'https://www.youtube.com/playlist?list=PL0123456789';

describe('pasteDecision', () => {
  it('loads a pasted video link, start time included', () => {
    expect(pasteDecision(LINK, HEALTHY)).toEqual({
      kind: 'load',
      source: { kind: 'youtube', id: 'dQw4w9WgXcQ', start: 42 },
    });
  });

  it('loads while the health is still unknown (the load itself reports a dead server)', () => {
    expect(pasteDecision(LINK, { status: 'unknown' })).toMatchObject({ kind: 'load' });
  });

  it('ignores any other pasted text silently', () => {
    expect(pasteDecision('', HEALTHY)).toEqual({ kind: 'ignore' });
    expect(pasteDecision('  some notes  ', HEALTHY)).toEqual({ kind: 'ignore' });
    expect(
      pasteDecision('https://vimeo.com/123', { status: 'down', code: 'BACKEND_DOWN' }),
    ).toEqual({ kind: 'ignore' });
  });

  it('ignores a bare word: an 11-letter one would otherwise read as a video id', () => {
    expect(pasteDecision('performance', HEALTHY)).toEqual({ kind: 'ignore' });
    expect(pasteDecision('dQw4w9WgXcQ', HEALTHY)).toEqual({ kind: 'ignore' });
  });

  it('explains a playlist-only link in a toast', () => {
    expect(pasteDecision(PLAYLIST, HEALTHY)).toEqual({ kind: 'toast', code: 'PLAYLIST_ONLY' });
  });

  it('says why YouTube cannot load instead of loading', () => {
    expect(pasteDecision(LINK, { status: 'down', code: 'BACKEND_DOWN' })).toEqual({
      kind: 'toast',
      code: 'BACKEND_DOWN',
    });
    expect(pasteDecision(LINK, NO_YTDLP)).toEqual({ kind: 'toast', code: 'YTDLP_MISSING' });
    expect(pasteDecision(PLAYLIST, NO_YTDLP)).toEqual({ kind: 'toast', code: 'YTDLP_MISSING' });
  });
});
