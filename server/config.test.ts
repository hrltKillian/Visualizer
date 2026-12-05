import { describe, expect, it } from 'vitest';
import { CACHE_CAP_BYTES } from '../shared/limits.ts';
import { resolveConfig } from './config.ts';

describe('resolveConfig', () => {
  it('defaults to yt-dlp in PATH and the platform cache folder', () => {
    expect(resolveConfig({}, 'darwin', '/Users/me')).toEqual({
      ytdlpPath: 'yt-dlp',
      cacheDir: '/Users/me/Library/Caches/visualizer',
      cacheCapBytes: CACHE_CAP_BYTES,
      ytdlpConfig: null,
    });
    expect(resolveConfig({}, 'linux', '/home/me').cacheDir).toBe('/home/me/.cache/visualizer');
    expect(resolveConfig({ XDG_CACHE_HOME: '/xdg' }, 'linux', '/home/me').cacheDir).toBe(
      '/xdg/visualizer',
    );
  });

  it('reads the environment overrides', () => {
    const env = {
      YTDLP_PATH: '/nope',
      VISUALIZER_CACHE_DIR: '/tmp/vz',
      VISUALIZER_CACHE_MAX_MB: '10',
      VISUALIZER_YTDLP_CONFIG: '/me/yt-dlp.conf',
    };
    expect(resolveConfig(env, 'darwin', '/Users/me')).toEqual({
      ytdlpPath: '/nope',
      cacheDir: '/tmp/vz',
      cacheCapBytes: 10 * 1024 ** 2,
      ytdlpConfig: '/me/yt-dlp.conf',
    });
  });

  it('ignores an invalid cache cap', () => {
    for (const value of ['0', '-5', 'abc', '']) {
      const env = { VISUALIZER_CACHE_MAX_MB: value };
      expect(resolveConfig(env, 'darwin', '/Users/me').cacheCapBytes).toBe(CACHE_CAP_BYTES);
    }
  });
});
