import { describe, expect, it, type Mock, vi } from 'vitest';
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

type FakeElement = {
  tagName: string;
  type: string;
  isContentEditable: boolean;
  attrs: Readonly<Record<string, string>>;
  closest: (selector: string) => object | null;
  matches: (selector: string) => boolean;
};

/** Whether `fake` has every `[name]` / `[name="value"]` in `list`. */
function hasAttrs(fake: FakeElement, list: string): boolean {
  return [...list.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(
    ([, name = '', value]) =>
      name in fake.attrs && (value === undefined || fake.attrs[name] === value),
  );
}

/** Enough of Element.matches for the shortcut selectors: `tag[attr="v"]:not([attr="v"])` lists. */
function matchesSelector(fake: FakeElement, selector: string): boolean {
  return selector.split(',').some((part) => {
    const parsed = /^([a-z]*)((?:\[[^\]]+\])*)(?::not\((\[[^\]]+\])\))?$/.exec(part.trim());
    if (!parsed) throw new Error(`Unsupported selector in the fake: ${part}`);
    const [, tag = '', attrs = '', negated] = parsed;
    return (
      (tag === '' || tag.toUpperCase() === fake.tagName) &&
      hasAttrs(fake, attrs) &&
      !(negated !== undefined && hasAttrs(fake, negated))
    );
  });
}

/** A focused element (no DOM under Vitest). `type` mirrors the DOM: an INPUT defaults to text. */
function element(
  tagName: string,
  {
    attrs = {},
    editable = false,
    inNoShortcuts = false,
  }: { attrs?: Record<string, string>; editable?: boolean; inNoShortcuts?: boolean } = {},
): EventTarget {
  const fake: FakeElement = {
    tagName,
    type: attrs.type ?? (tagName === 'INPUT' ? 'text' : ''),
    isContentEditable: editable,
    attrs,
    closest: (selector) =>
      inNoShortcuts && selector === `[${NO_SHORTCUTS_ATTRIBUTE}]` ? {} : null,
    matches: (selector) => matchesSelector(fake, selector),
  };
  return fake as unknown as EventTarget;
}

const idOf = (event: ShortcutEvent): string | undefined => findShortcut(SHORTCUTS, event)?.id;

type FakeActions = { [K in keyof Actions]: Mock };

function fakeActions(): FakeActions {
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
    dismissToast: vi.fn(),
    notify: vi.fn(),
    load: vi.fn(),
    cancelLoad: vi.fn(),
    retryLoad: vi.fn(),
    dismissError: vi.fn(),
    togglePlay: vi.fn(),
    seek: vi.fn(),
    seekBy: vi.fn(),
    setVolume: vi.fn(),
    nudgeVolume: vi.fn(),
    toggleMute: vi.fn(),
    nudgeAvOffset: vi.fn(),
    deleteHistory: vi.fn(),
    refreshBackend: vi.fn(),
  };
}

/** Every row: an AZERTY Mac keydown that triggers it, and the action call it must make. */
const ROWS: Record<string, { event: ShortcutEvent; action: keyof Actions; args: unknown[] }> = {
  playPause: { event: key({ key: ' ', code: 'Space' }), action: 'togglePlay', args: [] },
  seekBack: { event: key({ key: 'ArrowLeft', code: 'ArrowLeft' }), action: 'seekBy', args: [-5] },
  seekForward: {
    event: key({ key: 'ArrowRight', code: 'ArrowRight' }),
    action: 'seekBy',
    args: [5],
  },
  seekBackLong: {
    event: key({ key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: true }),
    action: 'seekBy',
    args: [-30],
  },
  seekForwardLong: {
    event: key({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: true }),
    action: 'seekBy',
    args: [30],
  },
  volumeUp: {
    event: key({ key: 'ArrowUp', code: 'ArrowUp' }),
    action: 'nudgeVolume',
    args: [0.05],
  },
  volumeDown: {
    event: key({ key: 'ArrowDown', code: 'ArrowDown' }),
    action: 'nudgeVolume',
    args: [-0.05],
  },
  // AZERTY: M sits where QWERTY has the semicolon.
  mute: { event: key({ key: 'm', code: 'Semicolon' }), action: 'toggleMute', args: [] },
  avEarlier: {
    event: key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true }),
    action: 'nudgeAvOffset',
    args: [-10],
  },
  avLater: {
    event: key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true }),
    action: 'nudgeAvOffset',
    args: [10],
  },
  fullscreen: { event: key({ key: 'f', code: 'KeyF' }), action: 'toggleFullscreen', args: [] },
  hideUi: { event: key({ key: 'h', code: 'KeyH' }), action: 'toggleUi', args: [] },
  nextPreset: { event: key({ key: 'p', code: 'KeyP' }), action: 'nextPreset', args: [] },
  prevPreset: {
    event: key({ key: 'P', code: 'KeyP', shiftKey: true }),
    action: 'prevPreset',
    args: [],
  },
  // AZERTY: A sits where QWERTY has Q.
  advanced: { event: key({ key: 'a', code: 'KeyQ' }), action: 'togglePanel', args: [] },
  // AZERTY: '?' is Shift+comma.
  help: {
    event: key({ key: '?', code: 'Comma', shiftKey: true }),
    action: 'toggleHelp',
    args: [],
  },
  debug: { event: key({ key: 'd', code: 'KeyD' }), action: 'setSetting', args: ['debug', true] },
  close: { event: key({ key: 'Escape', code: 'Escape' }), action: 'closeOverlay', args: [] },
};

describe('shortcut table', () => {
  it('has unique ids and gives every row exactly one of key or code', () => {
    const ids = SHORTCUTS.map((shortcut) => shortcut.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { match } of SHORTCUTS) {
      expect((match.key === undefined) !== (match.code === undefined)).toBe(true);
    }
  });

  it('never matches two rows with one key press (any modifiers, held or not)', () => {
    const keys = new Set(
      SHORTCUTS.flatMap(({ match }) => (match.key ? [match.key, match.key.toUpperCase()] : [])),
    );
    const codes = new Set(['Unidentified', ...SHORTCUTS.flatMap(({ match }) => match.code ?? [])]);
    const flags = [false, true];
    const overlaps: string[] = [];
    for (const k of keys) {
      for (const code of codes) {
        for (const shiftKey of flags) {
          for (const altKey of flags) {
            for (const repeat of flags) {
              const event = key({ key: k, code, shiftKey, altKey, repeat });
              const hits = SHORTCUTS.filter(({ match }) => matches(match, event));
              if (hits.length > 1) overlaps.push(hits.map(({ id }) => id).join(' + '));
            }
          }
        }
      }
    }
    expect(overlaps).toEqual([]);
  });

  it('uses no bracket or brace keys (dead keys on AZERTY)', () => {
    for (const { match } of SHORTCUTS) expect(match.key ?? '').not.toMatch(/[[\]{}]/);
  });

  it('labels keys with symbols for the help overlay', () => {
    for (const { keys } of SHORTCUTS) expect(keys).not.toMatch(/Arrow|^ $/);
    const label = (id: string): string | undefined => SHORTCUTS.find((s) => s.id === id)?.keys;
    expect(label('playPause')).toBe('Space');
    expect(label('seekBackLong')).toBe('Shift+←');
    expect(label('avLater')).toBe('Alt+→');
  });
});

describe('rows (AZERTY fixtures)', () => {
  it('covers every row', () => {
    expect(Object.keys(ROWS).sort()).toEqual(SHORTCUTS.map(({ id }) => id).sort());
  });

  for (const [id, { event, action, args }] of Object.entries(ROWS)) {
    it(`${id}: ${event.shiftKey ? 'Shift+' : ''}${event.altKey ? 'Alt+' : ''}'${event.key}' calls ${action}`, () => {
      const shortcut = findShortcut(SHORTCUTS, event);
      expect(shortcut?.id).toBe(id);
      const actions = fakeActions();
      shortcut?.run(actions);
      expect(actions[action]).toHaveBeenCalledExactlyOnceWith(...args);
      const calls = Object.values(actions).reduce((sum, mock) => sum + mock.mock.calls.length, 0);
      expect(calls).toBe(1);
    });
  }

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

describe('findShortcut', () => {
  it('follows the layout for letters, not the physical key', () => {
    expect(idOf(key({ key: 'd', code: 'KeyQ' }))).toBe('debug');
    expect(idOf(key({ key: 'q', code: 'KeyA' }))).toBeUndefined();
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
    expect(idOf(key({ key: ' ', code: 'Space', shiftKey: true }))).toBeUndefined();
    expect(idOf(key({ key: 'ArrowUp', code: 'ArrowUp', altKey: true }))).toBeUndefined();
    const shiftAltLeft = key({ key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: true, altKey: true });
    expect(idOf(shiftAltLeft)).toBeUndefined();
    // A '?' without Shift (another layout) is not the AZERTY/QWERTY help key.
    expect(idOf(key({ key: '?', code: 'Minus' }))).toBeUndefined();
  });

  it('leaves Ctrl and Meta chords to the browser', () => {
    expect(idOf(key({ key: 'p', code: 'KeyP', metaKey: true }))).toBeUndefined();
    expect(idOf(key({ key: 'f', code: 'KeyF', ctrlKey: true }))).toBeUndefined();
    expect(idOf(key({ key: 'ArrowLeft', code: 'ArrowLeft', metaKey: true }))).toBeUndefined();
  });

  it('repeats a held key only for the rows that opt in (seek, volume, AV offset)', () => {
    const held = (init: Pick<ShortcutEvent, 'key' | 'code'> & Partial<ShortcutEvent>) =>
      idOf(key({ ...init, repeat: true }));
    expect(held({ key: 'ArrowLeft', code: 'ArrowLeft' })).toBe('seekBack');
    expect(held({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: true })).toBe('seekForwardLong');
    expect(held({ key: 'ArrowDown', code: 'ArrowDown' })).toBe('volumeDown');
    expect(held({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true })).toBe('avEarlier');
    expect(held({ key: ' ', code: 'Space' })).toBeUndefined();
    expect(held({ key: 'm', code: 'Semicolon' })).toBeUndefined();
    expect(held({ key: 'f', code: 'KeyF' })).toBeUndefined();
    expect(held({ key: '?', code: 'Comma', shiftKey: true })).toBeUndefined();
  });

  /** The row each key runs with `target` focused (undefined: the target keeps the key). */
  const idsOn = (target: EventTarget, keys: string[]): (string | undefined)[] =>
    keys.map((k) => idOf(key({ key: k, code: '', shiftKey: k === '?', target })));

  it('leaves every key to text-entry fields and editable content', () => {
    const fields = [
      element('INPUT'),
      element('INPUT', { attrs: { type: 'search' } }),
      element('INPUT', { attrs: { type: 'number' } }),
      element('SELECT'),
      element('TEXTAREA'),
      element('DIV', { editable: true }),
    ];
    for (const field of fields) {
      expect(idsOn(field, ['p', ' ', 'ArrowLeft', 'Escape'])).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    }
    expect(idOf(key({ key: 'p', code: 'KeyP', target: element('BODY') }))).toBe('nextPreset');
  });

  it('leaves a range input its native keys and runs every other shortcut', () => {
    const range = element('INPUT', { attrs: { type: 'range' } });
    const native = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    for (const k of [...native, 'PageUp', 'PageDown']) {
      expect(idOf(key({ key: k, code: k, target: range }))).toBeUndefined();
    }
    expect(idsOn(range, [' ', 'm', 'f', 'p', '?', 'Escape'])).toEqual([
      'playPause',
      'mute',
      'fullscreen',
      'nextPreset',
      'help',
      'close',
    ]);
  });

  it('leaves Space and Enter to a focused button, link, summary or checkbox, and only those', () => {
    for (const control of [
      element('BUTTON'),
      element('A', { attrs: { href: '#' } }),
      element('SUMMARY'),
      element('DIV', { attrs: { role: 'button' } }),
      element('INPUT', { attrs: { type: 'checkbox' } }),
    ]) {
      expect(idsOn(control, [' ', 'Enter', 'ArrowLeft', 'm'])).toEqual([
        undefined,
        undefined,
        'seekBack',
        'mute',
      ]);
    }
    // A link without href is not focusable by Tab; a plain DIV does not press.
    expect(idsOn(element('A'), [' '])).toEqual(['playPause']);
    expect(idsOn(element('BODY'), [' '])).toEqual(['playPause']);
  });

  it('runs Space on the focused seek bar (it handles its own arrows, Home and End)', () => {
    const seekBar = element('DIV', { attrs: { role: 'slider', tabindex: '0' } });
    expect(idsOn(seekBar, [' ', 'm', 'Escape'])).toEqual(['playPause', 'mute', 'close']);
  });

  it('leaves the panel its keys but Escape, which still closes it (not from a text field)', () => {
    const inPanel = element('DIV', { inNoShortcuts: true });
    expect(idsOn(inPanel, ['p', ' ', 'a', 'ArrowLeft', 'Escape'])).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      'close',
    ]);
    const panelField = element('INPUT', { inNoShortcuts: true });
    expect(idsOn(panelField, ['Escape'])).toEqual([undefined]);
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

  /** A focused button: keydown events dispatched on it carry it as their target. */
  class FakeButton extends EventTarget {
    readonly tagName = 'BUTTON';
    readonly isContentEditable = false;
    closest(): null {
      return null;
    }
    matches(): boolean {
      return true;
    }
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

  it('lets Space press a focused button: no shortcut, default kept', () => {
    const button = new FakeButton();
    const actions = fakeActions();
    createShortcutHandler(SHORTCUTS, actions, button);
    const space = keydown({ key: ' ', code: 'Space' });
    button.dispatchEvent(space);
    expect(actions.togglePlay).not.toHaveBeenCalled();
    expect(space.defaultPrevented).toBe(false);
  });
});
