import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_TEXT } from '../../shared/errors.ts';
import { actionLabel, errorActions, messageParts } from './errorCard.ts';

describe('errorActions', () => {
  it("puts the text's own action first, then Back", () => {
    const copy = {
      kind: 'copy',
      label: 'Copy install command',
      text: 'brew install yt-dlp',
    } as const;
    expect(errorActions(copy)).toEqual([copy, { kind: 'back' }]);
    expect(errorActions({ kind: 'retry' })).toEqual([{ kind: 'retry' }, { kind: 'back' }]);
  });

  it('offers a single Back when the text has no action or its action is Back', () => {
    expect(errorActions(undefined)).toEqual([{ kind: 'back' }]);
    expect(errorActions({ kind: 'back' })).toEqual([{ kind: 'back' }]);
  });

  it('always leaves a way back, for every error code', () => {
    for (const code of ERROR_CODES) {
      const kinds = errorActions(ERROR_TEXT[code].action).map((action) => action.kind);
      expect(kinds.filter((kind) => kind === 'back')).toHaveLength(1);
    }
  });
});

describe('actionLabel', () => {
  it("uses the copy action's own label, and fixed labels otherwise", () => {
    expect(actionLabel({ kind: 'copy', label: 'Copy update command', text: 'x' })).toBe(
      'Copy update command',
    );
    expect(actionLabel({ kind: 'retry' })).toBe('Retry');
    expect(actionLabel({ kind: 'back' })).toBe('Back');
  });
});

describe('messageParts', () => {
  it('splits backtick spans out as code', () => {
    expect(messageParts('Start the app with `pnpm dev` (or `pnpm preview`).')).toEqual([
      { text: 'Start the app with ', code: false },
      { text: 'pnpm dev', code: true },
      { text: ' (or ', code: false },
      { text: 'pnpm preview', code: true },
      { text: ').', code: false },
    ]);
  });

  it('keeps a plain message whole', () => {
    expect(messageParts('Check your connection, then retry.')).toEqual([
      { text: 'Check your connection, then retry.', code: false },
    ]);
  });

  it('drops empty pieces around a message that starts or ends with code', () => {
    expect(messageParts('`brew install yt-dlp`')).toEqual([
      { text: 'brew install yt-dlp', code: true },
    ]);
  });
});
