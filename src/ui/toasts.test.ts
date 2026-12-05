import { describe, expect, it } from 'vitest';
import type { Toast } from '../app/types.ts';
import { toastChanges } from './toasts.ts';

const toast = (id: number): Toast => ({ id, title: `Toast ${id}` });

describe('toastChanges', () => {
  it('adds every toast to an empty stack', () => {
    expect(toastChanges([], [toast(1), toast(2)])).toEqual({
      added: [toast(1), toast(2)],
      removed: [],
    });
  });

  it('adds the new ids and removes the dismissed ones, by id', () => {
    expect(toastChanges([1, 2], [toast(2), toast(3)])).toEqual({
      added: [toast(3)],
      removed: [1],
    });
  });

  it('changes nothing when the same ids come back', () => {
    expect(toastChanges(new Set([4]), [toast(4)])).toEqual({ added: [], removed: [] });
  });
});
