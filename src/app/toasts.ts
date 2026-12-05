// Toast bookkeeping: the one way to raise a notice, and the pure removal used by dismissToast.
import { ERROR_TEXT, type ErrorCode } from '../../shared/errors.ts';
import type { Store } from '../core/types.ts';
import type { AppState, Toast } from './types.ts';

/** More would cover the visuals; the oldest goes first. */
export const MAX_TOASTS = 3;

// Page-wide counter rather than "max id in state + 1": once every toast is dismissed the state
// forgets its ids, and a reused id could be mistaken for a toast the view is still fading out.
let lastId = 0;

/** Shows `toast` (dropping the oldest beyond MAX_TOASTS) and returns its id, unique for the page. */
export function notify(store: Store<AppState>, toast: Omit<Toast, 'id'>): number {
  lastId += 1;
  const shown: Toast = { ...toast, id: lastId };
  store.set((state) => ({ toasts: [...state.toasts, shown].slice(-MAX_TOASTS) }));
  return shown.id;
}

/** A toast carrying an error's user-facing text (title and message of ERROR_TEXT[code]). */
export function notifyError(store: Store<AppState>, code: ErrorCode): number {
  const { title, message } = ERROR_TEXT[code];
  return notify(store, { title, message });
}

/** `toasts` without `id`; the same array when absent, so `toasts` subscribers stay quiet. */
export function removeToast(toasts: readonly Toast[], id: number): readonly Toast[] {
  return toasts.some((toast) => toast.id === id)
    ? toasts.filter((toast) => toast.id !== id)
    : toasts;
}
