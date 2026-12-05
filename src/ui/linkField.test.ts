import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '../../shared/errors.ts';
import { linkNote, linkSubmission } from './linkField.ts';

describe('linkSubmission', () => {
  it('loads a video link or a bare id, keeping a start time', () => {
    expect(linkSubmission('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s')).toEqual({
      kind: 'load',
      source: { kind: 'youtube', id: 'dQw4w9WgXcQ', start: 90 },
    });
    expect(linkSubmission(' dQw4w9WgXcQ ')).toEqual({
      kind: 'load',
      source: { kind: 'youtube', id: 'dQw4w9WgXcQ' },
    });
  });

  it('omits the start key when the link has none', () => {
    const result = linkSubmission('https://youtu.be/dQw4w9WgXcQ');
    expect(result.kind === 'load' && 'start' in result.source).toBe(false);
  });

  it('rejects other links and text as INVALID_URL, playlists as PLAYLIST_ONLY', () => {
    expect(linkSubmission('https://vimeo.com/123')).toEqual({
      kind: 'reject',
      code: 'INVALID_URL',
    });
    expect(linkSubmission('https://www.youtube.com/feed/trending')).toEqual({
      kind: 'reject',
      code: 'INVALID_URL',
    });
    expect(linkSubmission('https://www.youtube.com/playlist?list=PL0123456789')).toEqual({
      kind: 'reject',
      code: 'PLAYLIST_ONLY',
    });
  });

  it('does nothing for an empty field', () => {
    expect(linkSubmission('   ')).toEqual({ kind: 'empty' });
  });
});

describe('linkNote', () => {
  it('explains a rejected link with its error message', () => {
    expect(linkNote(null, 'PLAYLIST_ONLY')).toEqual({
      text: ERROR_TEXT.PLAYLIST_ONLY.message,
      tone: 'error',
    });
  });

  it('says why the field is disabled first, in a muted tone', () => {
    expect(linkNote('YTDLP_MISSING', 'INVALID_URL')).toEqual({
      text: ERROR_TEXT.YTDLP_MISSING.title,
      tone: 'muted',
    });
    expect(linkNote('BACKEND_DOWN', null)).toEqual({
      text: ERROR_TEXT.BACKEND_DOWN.title,
      tone: 'muted',
    });
  });

  it('shows nothing otherwise', () => {
    expect(linkNote(null, null)).toBeNull();
  });
});
