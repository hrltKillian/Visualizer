// THE shortcut table (it also feeds the help overlay) and the one keydown handler that runs it.
// Letters match event.key and digits event.code, so AZERTY and QWERTY press the same keys.
import type { Actions, AppState } from '../app/types.ts';
import type { Shortcut, ShortcutMatch } from './types.ts';

/** Elements under this attribute keep their keys (the Tweakpane root, future dialogs). */
export const NO_SHORTCUTS_ATTRIBUTE = 'data-no-shortcuts';

/** The KeyboardEvent fields the handler reads (plain objects in tests). */
export type ShortcutEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'repeat' | 'target'
>;

/** `state` lets toggles read what they flip (Actions only mutate). */
export function createShortcuts(state: () => Readonly<AppState>): readonly Shortcut[] {
  return [
    {
      id: 'nextPreset',
      group: 'Visuals',
      label: 'Next preset',
      keys: 'P',
      match: { key: 'p' },
      run: (actions) => actions.nextPreset(),
    },
    {
      id: 'prevPreset',
      group: 'Visuals',
      label: 'Previous preset',
      keys: 'Shift+P',
      match: { key: 'p', shift: true },
      run: (actions) => actions.prevPreset(),
    },
    {
      id: 'fullscreen',
      group: 'View',
      label: 'Fullscreen',
      keys: 'F',
      match: { key: 'f' },
      run: (actions) => actions.toggleFullscreen(),
    },
    {
      id: 'hideUi',
      group: 'View',
      label: 'Hide the interface',
      keys: 'H',
      match: { key: 'h' },
      run: (actions) => actions.toggleUi(),
    },
    {
      id: 'debug',
      group: 'App',
      label: 'Debug panel',
      keys: 'D',
      match: { key: 'd' },
      run: (actions) => actions.setSetting('debug', !state().settings.debug),
    },
    {
      id: 'close',
      group: 'App',
      label: 'Close',
      keys: 'Esc',
      match: { key: 'Escape' },
      run: (actions) => actions.closeOverlay(),
    },
  ];
}

const TYPING_TAGS: ReadonlySet<string> = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

/** Duck-typed so tests can pass plain objects (no DOM under Vitest). */
function isElement(target: EventTarget | null): target is HTMLElement {
  return typeof target === 'object' && target !== null && 'tagName' in target;
}

/** Keys typed into a field, or into a region that handles its own keys, are not shortcuts. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!isElement(target)) return false;
  return (
    TYPING_TAGS.has(target.tagName) ||
    target.isContentEditable ||
    target.closest(`[${NO_SHORTCUTS_ATTRIBUTE}]`) !== null
  );
}

/** Modifiers match exactly: P never fires on Shift+P, nor Shift+P on Alt+Shift+P. */
export function matches(match: ShortcutMatch, event: ShortcutEvent): boolean {
  if ((match.shift ?? false) !== event.shiftKey || (match.alt ?? false) !== event.altKey) {
    return false;
  }
  if (match.code !== undefined) return match.code === event.code;
  return match.key !== undefined && match.key.toLowerCase() === event.key.toLowerCase();
}

/** The row a keydown runs, if any. Ctrl/Meta chords stay the browser's; held keys do not repeat. */
export function findShortcut(
  shortcuts: readonly Shortcut[],
  event: ShortcutEvent,
): Shortcut | undefined {
  if (event.ctrlKey || event.metaKey || event.repeat || isTypingTarget(event.target)) {
    return undefined;
  }
  return shortcuts.find((shortcut) => matches(shortcut.match, event));
}

export function createShortcutHandler(
  shortcuts: readonly Shortcut[],
  actions: Actions,
  target: EventTarget = window,
): () => void {
  const onKeyDown = (event: Event): void => {
    const shortcut = findShortcut(shortcuts, event as KeyboardEvent);
    if (!shortcut) return;
    event.preventDefault();
    shortcut.run(actions);
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
