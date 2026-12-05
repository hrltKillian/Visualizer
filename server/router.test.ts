import { describe, expect, it } from 'vitest';
import { matchRoute } from './router.ts';

describe('matchRoute', () => {
  it('matches the collection routes', () => {
    expect(matchRoute('/api/health')).toEqual({ name: 'health' });
    expect(matchRoute('/api/tracks')).toEqual({ name: 'tracks' });
  });

  it.each([
    ['/api/tracks/dQw4w9WgXcQ', { name: 'track', id: 'dQw4w9WgXcQ' }],
    ['/api/tracks/-abcdefghij', { name: 'track', id: '-abcdefghij' }],
    ['/api/tracks/_abcdefghij/audio', { name: 'audio', id: '_abcdefghij' }],
    ['/api/tracks/--help12345/thumbnail', { name: 'thumbnail', id: '--help12345' }],
  ])('re-validates the id: %s', (path, route) => {
    expect(matchRoute(path)).toEqual(route);
  });

  it.each([
    '/api/tracks/abcdefghij',
    '/api/tracks/abcdefghijkl',
    '/api/tracks/abc%20efghij',
    '/api/tracks/https:%2F%2Fevil.example%2Fx',
    '/api/tracks/..%2F..%2Fetc',
    '/api/tracks/dQw4w9WgXc;/audio',
    '/api/tracks/dQw4w9WgXc$',
  ])('refuses a malformed or injected id: %s', (path) => {
    expect(matchRoute(path)).toEqual({ name: 'invalid-id' });
  });

  it.each([
    '/api',
    '/api/',
    '/api/nope',
    '/api/tracks/',
    '/api/tracks/dQw4w9WgXcQ/',
    '/api/tracks/dQw4w9WgXcQ/meta',
    '/api/tracks/dQw4w9WgXcQ/audio/x',
  ])('unknown path %s → null', (path) => {
    expect(matchRoute(path)).toBeNull();
  });
});
