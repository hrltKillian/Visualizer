import { describe, expect, it } from 'vitest';
import type { TrackMeta } from '../../shared/api.ts';
import type { VideoId } from '../../shared/youtube.ts';
import { RECENT_MAX, recentCards } from './recentRow.ts';

function meta(index: number, overrides: Partial<TrackMeta> = {}): TrackMeta {
  return {
    id: `track${String(index).padStart(6, '0')}` as VideoId,
    title: `Track ${index}`,
    artist: null,
    channel: null,
    duration: 215.6,
    audioMime: 'audio/webm',
    bytes: 1,
    hasThumbnail: true,
    addedAt: 0,
    lastPlayedAt: 0,
    ...overrides,
  };
}

describe('recentCards', () => {
  it('maps a track to its card: title, m:ss duration, same-origin thumbnail', () => {
    expect(recentCards([meta(1)])).toEqual([
      {
        id: 'track000001',
        title: 'Track 1',
        duration: '3:35',
        thumbnail: '/api/tracks/track000001/thumbnail',
      },
    ]);
  });

  it('shows a glyph (no thumbnail URL) when the track has none', () => {
    expect(recentCards([meta(1, { hasThumbnail: false })])[0]?.thumbnail).toBeNull();
  });

  it('keeps the history order and at most RECENT_MAX cards', () => {
    const history = Array.from({ length: RECENT_MAX + 3 }, (_, index) => meta(index));
    const cards = recentCards(history);
    expect(cards).toHaveLength(RECENT_MAX);
    expect(cards.map((card) => card.id)).toEqual(history.slice(0, RECENT_MAX).map((t) => t.id));
  });

  it('is empty for an empty history', () => {
    expect(recentCards([])).toEqual([]);
  });
});
