import { describe, expect, it } from 'vitest';
import type { HealthResponse } from '../../shared/api.ts';
import type { BackendState } from '../app/types.ts';
import { bannerState, youtubeBlocker } from './backendHealth.ts';

function up(health: Partial<HealthResponse>): BackendState {
  return {
    status: 'up',
    health: {
      ytdlp: { version: '2026.11.23' },
      jsRuntime: 'deno',
      ...health,
    },
  };
}

describe('youtubeBlocker', () => {
  it('blocks YouTube while the API is down or yt-dlp is missing', () => {
    expect(youtubeBlocker({ status: 'down', code: 'BACKEND_DOWN' })).toBe('BACKEND_DOWN');
    expect(youtubeBlocker(up({ ytdlp: null, jsRuntime: 'node' }))).toBe('YTDLP_MISSING');
  });

  it("names a running API's own error, not 'unreachable'", () => {
    expect(youtubeBlocker({ status: 'down', code: 'FORBIDDEN' })).toBe('FORBIDDEN');
    expect(bannerState({ status: 'down', code: 'FORBIDDEN' })).toEqual({
      code: 'FORBIDDEN',
      quiet: false,
    });
  });

  it('lets links through while healthy, without Deno, or before the first health answer', () => {
    expect(youtubeBlocker(up({}))).toBeNull();
    expect(youtubeBlocker(up({ jsRuntime: 'node' }))).toBeNull();
    expect(youtubeBlocker({ status: 'unknown' })).toBeNull();
  });
});

describe('bannerState', () => {
  it('warns about what blocks YouTube', () => {
    expect(bannerState({ status: 'down', code: 'BACKEND_DOWN' })).toEqual({
      code: 'BACKEND_DOWN',
      quiet: false,
    });
    expect(bannerState(up({ ytdlp: null, jsRuntime: 'node' }))).toEqual({
      code: 'YTDLP_MISSING',
      quiet: false,
    });
  });

  it('only notes a missing Deno, since downloads still work', () => {
    expect(bannerState(up({ jsRuntime: 'node' }))).toEqual({
      code: 'JS_RUNTIME_MISSING',
      quiet: true,
    });
  });

  it('says nothing while the health is unknown or healthy', () => {
    expect(bannerState({ status: 'unknown' })).toBeNull();
    expect(bannerState(up({}))).toBeNull();
  });
});
