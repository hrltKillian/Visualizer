// Minimal observable state: shallow-merged patches, selector subscriptions, synchronous notify.

import type { Store, Unsubscribe } from './types.ts';

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();

  return {
    get: () => state,

    set(patch) {
      const partial = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...partial };
      // Live Set iteration: a listener removed by an earlier callback is skipped, as expected.
      for (const listener of listeners) listener();
    },

    select(selector, cb): Unsubscribe {
      // Each subscription keeps its own last value, so nested set() calls never replay a change.
      let current = selector(state);
      const listener = (): void => {
        const value = selector(state);
        if (Object.is(value, current)) return;
        const previous = current;
        current = value;
        cb(value, previous);
      };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
