import { describe, expect, it } from 'vitest';
import { isFileDrag } from './dropzone.ts';

describe('isFileDrag', () => {
  it('reacts to file drags only', () => {
    expect(isFileDrag(['Files'])).toBe(true);
    expect(isFileDrag(['text/uri-list', 'Files'])).toBe(true);
    expect(isFileDrag(['text/plain', 'text/html'])).toBe(false);
    expect(isFileDrag([])).toBe(false);
    expect(isFileDrag(undefined)).toBe(false);
  });
});
