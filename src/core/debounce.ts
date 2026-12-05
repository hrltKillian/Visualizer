// Trailing-edge debounce for autosave and URL updates, with flush (pagehide) and cancel.

export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  /** Runs the pending call now (with its latest arguments), if any. */
  flush(): void;
  /** Drops the pending call. */
  cancel(): void;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: A | null = null;

  const cancel = (): void => {
    clearTimeout(timer);
    pending = null;
  };
  const flush = (): void => {
    const args = pending;
    // Cleared before running so `fn` may schedule a new call itself.
    cancel();
    if (args) fn(...args);
  };
  const debounced = (...args: A): void => {
    clearTimeout(timer);
    pending = args;
    timer = setTimeout(flush, ms);
  };

  return Object.assign(debounced, { flush, cancel });
}
