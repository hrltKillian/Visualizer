import { describe, expect, it, vi } from 'vitest';
import { createStore } from './store.ts';

interface State {
  volume: number;
  muted: boolean;
  tags: string[];
}

const initial = (): State => ({ volume: 0.5, muted: false, tags: [] });

describe('createStore', () => {
  it('shallow-merges patches and function patches', () => {
    const store = createStore(initial());
    store.set({ volume: 0.8 });
    expect(store.get()).toEqual({ volume: 0.8, muted: false, tags: [] });
    store.set((s) => ({ muted: !s.muted, volume: s.volume / 2 }));
    expect(store.get()).toEqual({ volume: 0.4, muted: true, tags: [] });
  });

  it('never mutates the previous state object', () => {
    const store = createStore(initial());
    const before = store.get();
    store.set({ volume: 1 });
    expect(before.volume).toBe(0.5);
    expect(store.get()).not.toBe(before);
  });

  it('notifies synchronously with (value, previous) only when the slice changes', () => {
    const store = createStore(initial());
    const cb = vi.fn();
    store.select((s) => s.volume, cb);

    store.set({ muted: true });
    expect(cb).not.toHaveBeenCalled();
    store.set({ volume: 0.5 });
    expect(cb).not.toHaveBeenCalled();

    store.set({ volume: 0.9 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenLastCalledWith(0.9, 0.5);

    store.set({ volume: 0.1 });
    expect(cb).toHaveBeenLastCalledWith(0.1, 0.9);
  });

  it('compares with Object.is (reference identity, NaN equal to itself)', () => {
    const store = createStore(initial());
    const tagsCb = vi.fn();
    const nanCb = vi.fn();
    store.select((s) => s.tags, tagsCb);
    store.set({ volume: Number.NaN });
    store.select((s) => s.volume, nanCb);

    store.set((s) => ({ tags: s.tags }));
    store.set({ volume: Number.NaN });
    expect(tagsCb).not.toHaveBeenCalled();
    expect(nanCb).not.toHaveBeenCalled();

    store.set({ tags: [] });
    expect(tagsCb).toHaveBeenCalledTimes(1);
  });

  it('stops notifying after unsubscribe', () => {
    const store = createStore(initial());
    const cb = vi.fn();
    const unsubscribe = store.select((s) => s.volume, cb);
    unsubscribe();
    store.set({ volume: 1 });
    expect(cb).not.toHaveBeenCalled();
  });

  it('supports unsubscribing during a notification', () => {
    const store = createStore(initial());
    const calls: string[] = [];
    const offSelf = store.select(
      (s) => s.volume,
      () => {
        calls.push('self');
        offSelf();
      },
    );
    store.select(
      (s) => s.volume,
      () => {
        calls.push('first');
        offLater();
      },
    );
    const offLater = store.select(
      (s) => s.volume,
      () => calls.push('later'),
    );

    store.set({ volume: 1 });
    store.set({ volume: 2 });
    expect(calls).toEqual(['self', 'first', 'first']);
  });

  it('reports each change once when a callback sets state itself', () => {
    const store = createStore(initial());
    store.select(
      (s) => s.volume,
      (volume) => {
        if (volume > 1) store.set({ volume: 1 });
      },
    );
    const seen: [number, number][] = [];
    store.select(
      (s) => s.volume,
      (value, previous) => seen.push([value, previous]),
    );

    store.set({ volume: 3 });
    expect(store.get().volume).toBe(1);
    expect(seen).toEqual([[1, 0.5]]);
  });
});
