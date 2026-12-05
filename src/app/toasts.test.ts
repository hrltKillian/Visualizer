import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '../../shared/errors.ts';
import { createStore } from '../core/store.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';
import { MAX_TOASTS, notify, notifyError, removeToast } from './toasts.ts';

function createAppStore() {
  return createStore(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({}),
      presetOriginId: null,
    }),
  );
}

describe('notify', () => {
  it('appends the toast with a fresh id and returns that id', () => {
    const store = createAppStore();
    const first = notify(store, { title: 'Saved' });
    const second = notify(store, { title: 'Storage full', message: 'Running from memory.' });
    expect(second).toBe(first + 1);
    expect(store.get().toasts).toEqual([
      { id: first, title: 'Saved' },
      { id: second, title: 'Storage full', message: 'Running from memory.' },
    ]);
  });

  it(`keeps the newest ${MAX_TOASTS}, dropping the oldest`, () => {
    const store = createAppStore();
    const ids = ['a', 'b', 'c', 'd'].map((title) => notify(store, { title }));
    expect(store.get().toasts.map((toast) => toast.title)).toEqual(['b', 'c', 'd']);
    expect(store.get().toasts.map((toast) => toast.id)).toEqual(ids.slice(1));
  });

  it('never reuses an id, even once every toast is gone', () => {
    const store = createAppStore();
    const first = notify(store, { title: 'one' });
    store.set((state) => ({ toasts: removeToast(state.toasts, first) }));
    expect(store.get().toasts).toEqual([]);
    expect(notify(store, { title: 'two' })).toBeGreaterThan(first);
  });
});

describe('notifyError', () => {
  it("shows the error's title and message", () => {
    const store = createAppStore();
    const id = notifyError(store, 'UNSUPPORTED_FILE');
    const { title, message } = ERROR_TEXT.UNSUPPORTED_FILE;
    expect(store.get().toasts).toEqual([{ id, title, message }]);
  });
});

describe('removeToast', () => {
  const toasts = [
    { id: 4, title: 'a' },
    { id: 5, title: 'b' },
  ];

  it('removes the toast with that id', () => {
    expect(removeToast(toasts, 4)).toEqual([{ id: 5, title: 'b' }]);
  });

  it('returns the same array when the id is absent', () => {
    expect(removeToast(toasts, 9)).toBe(toasts);
  });
});
