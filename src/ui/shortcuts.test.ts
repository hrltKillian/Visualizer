import { describe, expect, it, vi } from 'vitest';
import { SETTINGS_SCHEMA } from '../app/settings.ts';
import { initialState } from '../app/state.ts';
import type { Actions, AppState } from '../app/types.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import {
  createShortcutHandler,
  createShortcuts,
  findShortcut,
  matches,
  NO_SHORTCUTS_ATTRIBUTE,
  type ShortcutEvent,
} from './shortcuts.ts';

const state: AppState = initialState({
  settings: defaultValues(SETTINGS_SCHEMA),
  preset: sanitizePreset({}),
  presetOriginId: null,
});
const SHORTCUTS = createShortcuts(() => state);

/** A keydown as an AZERTY Mac produces it (no DOM under Vitest). */
function key(init: Partial<ShortcutEvent> & Pick<ShortcutEvent, 'key' | 'code'>): ShortcutEvent {
  return {
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    target: null,
    ...init,
  };
}

function element(tagName: string, { editable = false, inNoShortcuts = false } = {}): EventTarget {
  const fake = {
    tagName,
    isContentEditable: editable,
    closest: (selector: string) =>
      inNoShortcuts && selector === `[${NO_SHORTCUTS_ATTRIBUTE}]` ? {} : null,
  };
  return fake as unknown as EventTarget;
}

const idOf = (event: ShortcutEvent): string | undefined => findShortcut(SHORTCUTS, event)?.id;

function fakeActions(): Actions {
  return {
    applyPreset: vi.fn(),
    nextPreset: vi.fn(),
    prevPreset: vi.fn(),
    editPreset: vi.fn(),
    setSetting: vi.fn(),
    toggleUi: vi.fn(),
    toggleDrawer: vi.fn(),
    togglePanel: vi.fn(),
    toggleHelp: vi.fn(),
    closeOverlay: vi.fn(),
    toggleFullscreen: vi.fn(),
  };
}

describe('shortcut table', () => {
  it('has unique ids and gives every row exactly one of key or code', () => {
    const ids = SHORTCUTS.map((shortcut) => shortcut.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { match } of SHORTCUTS) {
      expect((match.key === undefined) !== (match.code === undefined)).toBe(true);
    }
  });

  it('never matches two rows with one key press', () => {
    const signatures = SHORTCUTS.map(({ match }) =>
      [
        match.key?.toLowerCase() ?? `code:${match.code}`,
        match.shift ?? false,
        match.alt ?? false,
      ].join('|'),
    );
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it('uses no bracket or brace keys (dead keys on AZERTY)', () => {
    for (const { match } of SHORTCUTS) expect(match.key ?? '').not.toMatch(/[[\]{}]/);
  });
});

describe('findShortcut (AZERTY fixtures)', () => {
  it('reads letters from event.key, case-insensitively', () => {
    expect(idOf(key({ key: 'p', code: 'KeyP' }))).toBe('nextPreset');
    expect(idOf(key({ key: 'P', code: 'KeyP', shiftKey: true }))).toBe('prevPreset');
    expect(idOf(key({ key: 'f', code: 'KeyF' }))).toBe('fullscreen');
    expect(idOf(key({ key: 'h', code: 'KeyH' }))).toBe('hideUi');
    expect(idOf(key({ key: 'd', code: 'KeyD' }))).toBe('debug');
    expect(idOf(key({ key: 'Escape', code: 'Escape' }))).toBe('close');
  });

  it('follows the layout for letters, not the physical key', () => {
    // AZERTY: the key labelled A sits where QWERTY has Q.
    expect(idOf(key({ key: 'd', code: 'KeyQ' }))).toBe('debug');
    expect(idOf(key({ key: 'q', code: 'KeyD' }))).toBeUndefined();
    // Caps Lock on: an unshifted P still reads as P.
    expect(idOf(key({ key: 'P', code: 'KeyP' }))).toBe('nextPreset');
  });

  it('reads digits from event.code: AZERTY 1 types & without Shift', () => {
    const azertyOne = key({ key: '&', code: 'Digit1' });
    expect(matches({ code: 'Digit1' }, azertyOne)).toBe(true);
    expect(matches({ code: 'Digit2' }, azertyOne)).toBe(false);
    expect(matches({ key: '1' }, azertyOne)).toBe(false);
  });

  it('requires the modifiers to match exactly', () => {
    expect(idOf(key({ key: 'F', code: 'KeyF', shiftKey: true }))).toBeUndefined();
    expect(idOf(key({ key: 'p', code: 'KeyP', altKey: true }))).toBeUndefined();
    expect(idOf(key({ key: 'P', code: 'KeyP', shiftKey: true, altKey: true }))).toBeUndefined();
  });

  it('leaves Ctrl and Meta chords to the browser', () => {
    expect(idOf(key({ key: 'p', code: 'KeyP', metaKey: true }))).toBeUndefined();
    expect(idOf(key({ key: 'f', code: 'KeyF', ctrlKey: true }))).toBeUndefined();
  });

  it('does not repeat while a key is held', () => {
    expect(idOf(key({ key: 'f', code: 'KeyF', repeat: true }))).toBeUndefined();
  });

  it('ignores keys typed into fields, editable content and the panel', () => {
    for (const tag of ['INPUT', 'SELECT', 'TEXTAREA']) {
      expect(idOf(key({ key: 'p', code: 'KeyP', target: element(tag) }))).toBeUndefined();
    }
    const editable = element('DIV', { editable: true });
    expect(idOf(key({ key: 'p', code: 'KeyP', target: editable }))).toBeUndefined();
    const inPanel = element('DIV', { inNoShortcuts: true });
    expect(idOf(key({ key: 'p', code: 'KeyP', target: inPanel }))).toBeUndefined();
    expect(idOf(key({ key: 'p', code: 'KeyP', target: element('BODY') }))).toBe('nextPreset');
  });
});

describe('rows', () => {
  it('runs the matching action', () => {
    const actions = fakeActions();
    const run = (event: ShortcutEvent): void => findShortcut(SHORTCUTS, event)?.run(actions);
    run(key({ key: 'p', code: 'KeyP' }));
    run(key({ key: 'P', code: 'KeyP', shiftKey: true }));
    run(key({ key: 'f', code: 'KeyF' }));
    run(key({ key: 'h', code: 'KeyH' }));
    run(key({ key: 'Escape', code: 'Escape' }));
    expect(actions.nextPreset).toHaveBeenCalledOnce();
    expect(actions.prevPreset).toHaveBeenCalledOnce();
    expect(actions.toggleFullscreen).toHaveBeenCalledOnce();
    expect(actions.toggleUi).toHaveBeenCalledOnce();
    expect(actions.closeOverlay).toHaveBeenCalledOnce();
  });

  it('D flips the debug setting it reads from the state', () => {
    let current = state;
    const shortcuts = createShortcuts(() => current);
    const actions = fakeActions();
    const debug = findShortcut(shortcuts, key({ key: 'd', code: 'KeyD' }));
    debug?.run(actions);
    expect(actions.setSetting).toHaveBeenLastCalledWith('debug', true);
    current = { ...state, settings: { ...state.settings, debug: true } };
    debug?.run(actions);
    expect(actions.setSetting).toHaveBeenLastCalledWith('debug', false);
  });
});

describe('createShortcutHandler', () => {
  function keydown(init: Record<string, unknown>): Event {
    const event = new Event('keydown', { cancelable: true });
    return Object.assign(event, {
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      repeat: false,
      ...init,
    });
  }

  it('runs matches, prevents their default, and detaches on dispose', () => {
    const target = new EventTarget();
    const actions = fakeActions();
    const dispose = createShortcutHandler(SHORTCUTS, actions, target);
    const hit = keydown({ key: 'p', code: 'KeyP' });
    const miss = keydown({ key: 'z', code: 'KeyW' });
    target.dispatchEvent(hit);
    target.dispatchEvent(miss);
    expect(actions.nextPreset).toHaveBeenCalledOnce();
    expect(hit.defaultPrevented).toBe(true);
    expect(miss.defaultPrevented).toBe(false);
    dispose();
    target.dispatchEvent(keydown({ key: 'p', code: 'KeyP' }));
    expect(actions.nextPreset).toHaveBeenCalledOnce();
  });
});
