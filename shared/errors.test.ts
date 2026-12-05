import { describe, expect, it } from 'vitest';
import { appError, ERROR_CODES, ERROR_TEXT, isAppError } from './errors.ts';

describe('ERROR_TEXT', () => {
  it.each(ERROR_CODES)('%s has a non-empty title and message', (code) => {
    const { title, message } = ERROR_TEXT[code];
    expect(title.trim()).not.toBe('');
    expect(message.trim()).not.toBe('');
  });
});

describe('appError', () => {
  it('omits detail when undefined', () => {
    const error = appError('NETWORK');
    expect(error).toStrictEqual({ code: 'NETWORK' });
    expect('detail' in error).toBe(false);
  });

  it('keeps a given detail, even an empty one', () => {
    expect(appError('YT_BLOCKED', 'ERROR: HTTP 403')).toStrictEqual({
      code: 'YT_BLOCKED',
      detail: 'ERROR: HTTP 403',
    });
    expect(appError('UNKNOWN', '')).toStrictEqual({ code: 'UNKNOWN', detail: '' });
  });
});

describe('isAppError', () => {
  it.each([
    appError('NETWORK'),
    appError('UNKNOWN', 'boom'),
    JSON.parse(JSON.stringify(appError('BOT_CHECK', 'detail'))),
    { code: 'CANCELLED', extra: true },
  ])('accepts %j', (value) => {
    expect(isAppError(value)).toBe(true);
  });

  it.each([
    null,
    undefined,
    'NETWORK',
    42,
    [],
    {},
    { code: 42 },
    { code: 'NOT_A_CODE' },
    { code: 'network' },
    { code: 'toString' },
    new Error('NETWORK'),
  ])('rejects %j', (value) => {
    expect(isAppError(value)).toBe(false);
  });
});
