// THE shortcut table (it also feeds the help overlay) and the one keydown handler that runs it.
// Letters match event.key and digits event.code, so AZERTY and QWERTY press the same keys.
import type { Actions, AppState } from '../app/types.ts';
import type { Shortcut, ShortcutMatch } from './types.ts';

/** Elements under this attribute keep their keys, Escape aside (the Tweakpane root, future dialogs). */
export const NO_SHORTCUTS_ATTRIBUTE = 'data-no-shortcuts';

/** The KeyboardEvent fields the handler reads (plain objects in tests). */
export type ShortcutEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'repeat' | 'target'
>;

/** Seek steps, shared with the seek bar's own keys (transport.ts). */
export const SEEK_STEP_S = 5;
export const SEEK_LONG_STEP_S = 30;
const VOLUME_STEP = 0.05;
const AV_OFFSET_STEP_MS = 10;

/** `state` lets toggles read what they flip (Actions only mutate). Rows are in help order. */
export function createShortcuts(state: () => Readonly<AppState>): readonly Shortcut[] {
  return [
    {
      id: 'playPause',
      group: 'Playback',
      label: 'Play / pause',
      keys: 'Space',
      match: { key: ' ' },
      run: (actions) => actions.togglePlay(),
    },
    {
      id: 'seekBack',
      group: 'Playback',
      label: `Back ${SEEK_STEP_S} s`,
      keys: '←',
      match: { key: 'ArrowLeft', repeat: true },
      run: (actions) => actions.seekBy(-SEEK_STEP_S),
    },
    {
      id: 'seekForward',
      group: 'Playback',
      label: `Forward ${SEEK_STEP_S} s`,
      keys: '→',
      match: { key: 'ArrowRight', repeat: true },
      run: (actions) => actions.seekBy(SEEK_STEP_S),
    },
    {
      id: 'seekBackLong',
      group: 'Playback',
      label: `Back ${SEEK_LONG_STEP_S} s`,
      keys: 'Shift+←',
      match: { key: 'ArrowLeft', shift: true, repeat: true },
      run: (actions) => actions.seekBy(-SEEK_LONG_STEP_S),
    },
    {
      id: 'seekForwardLong',
      group: 'Playback',
      label: `Forward ${SEEK_LONG_STEP_S} s`,
      keys: 'Shift+→',
      match: { key: 'ArrowRight', shift: true, repeat: true },
      run: (actions) => actions.seekBy(SEEK_LONG_STEP_S),
    },
    {
      id: 'volumeUp',
      group: 'Playback',
      label: 'Volume up',
      keys: '↑',
      match: { key: 'ArrowUp', repeat: true },
      run: (actions) => actions.nudgeVolume(VOLUME_STEP),
    },
    {
      id: 'volumeDown',
      group: 'Playback',
      label: 'Volume down',
      keys: '↓',
      match: { key: 'ArrowDown', repeat: true },
      run: (actions) => actions.nudgeVolume(-VOLUME_STEP),
    },
    {
      id: 'mute',
      group: 'Playback',
      label: 'Mute',
      keys: 'M',
      match: { key: 'm' },
      run: (actions) => actions.toggleMute(),
    },
    {
      // Positive offset = visuals later (MediaClock).
      id: 'avEarlier',
      group: 'Playback',
      label: `Visuals ${AV_OFFSET_STEP_MS} ms earlier`,
      keys: 'Alt+←',
      match: { key: 'ArrowLeft', alt: true, repeat: true },
      run: (actions) => actions.nudgeAvOffset(-AV_OFFSET_STEP_MS),
    },
    {
      id: 'avLater',
      group: 'Playback',
      label: `Visuals ${AV_OFFSET_STEP_MS} ms later`,
      keys: 'Alt+→',
      match: { key: 'ArrowRight', alt: true, repeat: true },
      run: (actions) => actions.nudgeAvOffset(AV_OFFSET_STEP_MS),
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
      id: 'advanced',
      group: 'App',
      label: 'Advanced panel',
      keys: 'A',
      match: { key: 'a' },
      run: (actions) => actions.togglePanel(),
    },
    {
      // '?' needs Shift on AZERTY (the comma key) and QWERTY (the slash key) alike.
      id: 'help',
      group: 'App',
      label: 'Keyboard shortcuts',
      keys: '?',
      match: { key: '?', shift: true },
      run: (actions) => actions.toggleHelp(),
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
      label: 'Close or cancel',
      keys: 'Esc',
      match: { key: 'Escape' },
      run: (actions) => actions.closeOverlay(),
    },
  ];
}

/*
 * Focus rule: the focused element keeps the keys it uses itself, every other key is a shortcut.
 * - Text-entry fields (TEXTAREA, SELECT, contenteditable, a text-like INPUT) keep every key.
 * - A range INPUT keeps its native keys (arrows, Home, End, PageUp/Down): Space, M, Esc still run.
 * - Buttons, links, <summary> and other non-text INPUTs keep Space and Enter (they press them).
 * - Inside [data-no-shortcuts] (the Tweakpane root) only Escape runs, so it still closes overlays.
 * - The seek bar (role=slider) handles its own keys and stops them (transport.ts): it needs no rule.
 */
const TEXT_TAGS: ReadonlySet<string> = new Set(['SELECT', 'TEXTAREA']);
/** INPUT types nobody types text into; every other type (text, number, date...) is a text field. */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'range',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'color',
  'file',
  'image',
]);
const RANGE_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const ACTIVATION_KEYS: ReadonlySet<string> = new Set([' ', 'Enter']);
// Text INPUTs return earlier, so `input` here is a checkbox, radio, button...; a range has no
// Space or Enter action, so it is left out and Space plays/pauses from the volume slider.
const CONTROL_SELECTOR = 'button, a[href], summary, [role="button"], input:not([type="range"])';

/** Duck-typed so tests can pass plain objects (no DOM under Vitest). */
function isElement(target: EventTarget | null): target is HTMLElement {
  return typeof target === 'object' && target !== null && 'tagName' in target;
}

function isTextField(target: HTMLElement): boolean {
  if (target.tagName === 'INPUT') {
    return !NON_TEXT_INPUT_TYPES.has((target as HTMLInputElement).type);
  }
  return TEXT_TAGS.has(target.tagName) || target.isContentEditable;
}

/** Whether the focused `event.target` keeps `event.key` for itself (see the focus rule above). */
function targetKeepsKey(event: ShortcutEvent): boolean {
  const { target, key } = event;
  if (!isElement(target)) return false;
  if (isTextField(target)) return true;
  if (target.closest(`[${NO_SHORTCUTS_ATTRIBUTE}]`) !== null) return key !== 'Escape';
  if (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range') {
    return RANGE_KEYS.has(key);
  }
  return ACTIVATION_KEYS.has(key) && target.matches(CONTROL_SELECTOR);
}

/**
 * Modifiers match exactly: P never fires on Shift+P, nor Shift+P on Alt+Shift+P. Auto-repeat
 * (a held key) only fires rows that opt in.
 */
export function matches(match: ShortcutMatch, event: ShortcutEvent): boolean {
  if ((match.shift ?? false) !== event.shiftKey || (match.alt ?? false) !== event.altKey) {
    return false;
  }
  if (event.repeat && !match.repeat) return false;
  if (match.code !== undefined) return match.code === event.code;
  return match.key !== undefined && match.key.toLowerCase() === event.key.toLowerCase();
}

/** The row a keydown runs, if any. Ctrl/Meta chords stay the browser's, and so do fields' keys. */
export function findShortcut(
  shortcuts: readonly Shortcut[],
  event: ShortcutEvent,
): Shortcut | undefined {
  if (event.ctrlKey || event.metaKey || targetKeepsKey(event)) return undefined;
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
