import type { ConfigEnv, UserConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { localApi } from './plugin.ts';

const applies = (env: ConfigEnv): boolean => {
  const { apply } = localApi();
  if (typeof apply !== 'function') throw new Error('apply must be a function');
  return apply({} as UserConfig, env);
};

describe('localApi', () => {
  it('is named and mounted in both the dev and preview servers', () => {
    const plugin = localApi();
    expect(plugin.name).toBe('visualizer-local-api');
    expect(plugin.configureServer).toBe(plugin.configurePreviewServer);
  });

  it('only applies to vite dev and vite preview', () => {
    expect(applies({ command: 'serve', mode: 'development' })).toBe(true);
    expect(applies({ command: 'serve', mode: 'production', isPreview: true })).toBe(true);
  });

  it('never applies under Vitest (mode test) or in a build', () => {
    expect(applies({ command: 'serve', mode: 'test' })).toBe(false);
    expect(applies({ command: 'build', mode: 'production' })).toBe(false);
  });
});
