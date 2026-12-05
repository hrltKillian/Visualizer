// Toast stack (bottom centre): one card per state.toasts entry, each with a close button and a
// 5 s auto-dismiss. The stack is a polite live region, so new notices are announced.
import './styles/toasts.css';
import type { Toast } from '../app/types.ts';
import { el, iconButton, unmounter, watch } from './dom.ts';
import type { Mount } from './types.ts';

/** How long a toast stays up unless closed first. */
export const TOAST_MS = 5000;
/** Matches --dur: the leave transition runs before the node goes. */
const LEAVE_MS = 240;

export interface ToastChanges {
  added: Toast[];
  removed: number[];
}

/** Which toasts to create and which shown ids to remove, by id. */
export function toastChanges(shown: Iterable<number>, toasts: readonly Toast[]): ToastChanges {
  const ids = new Set(toasts.map((toast) => toast.id));
  const before = new Set(shown);
  return {
    added: toasts.filter((toast) => !before.has(toast.id)),
    removed: [...before].filter((id) => !ids.has(id)),
  };
}

export const mountToasts: Mount = (root, store, actions) => {
  // role=status is atomic by default: without aria-atomic=false each new toast re-reads the stack.
  const stack = el('div', { class: 'toasts', attrs: { role: 'status', 'aria-atomic': 'false' } });
  const shown = new Map<number, { node: HTMLElement; timer: number }>();

  const add = (toast: Toast): void => {
    const node = el('div', { class: 'toast glass' }, [
      el('div', { class: 'toast-text' }, [
        el('p', { class: 'toast-title', text: toast.title }),
        ...(toast.message ? [el('p', { class: 'toast-message', text: toast.message })] : []),
      ]),
      iconButton('close', 'Dismiss', () => actions.dismissToast(toast.id)),
    ]);
    const timer = window.setTimeout(() => actions.dismissToast(toast.id), TOAST_MS);
    shown.set(toast.id, { node, timer });
    stack.append(node);
  };

  const remove = (id: number): void => {
    const entry = shown.get(id);
    if (!entry) return;
    shown.delete(id);
    window.clearTimeout(entry.timer);
    entry.node.classList.add('is-leaving');
    window.setTimeout(() => entry.node.remove(), LEAVE_MS);
  };

  const render = (toasts: readonly Toast[]): void => {
    const { added, removed } = toastChanges(shown.keys(), toasts);
    for (const id of removed) remove(id);
    for (const toast of added) add(toast);
  };

  root.append(stack);
  return unmounter(
    [
      watch(store, (state) => state.toasts, render),
      () => {
        for (const { timer } of shown.values()) window.clearTimeout(timer);
      },
    ],
    stack,
  );
};
