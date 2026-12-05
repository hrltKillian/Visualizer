import { describe, expect, it } from 'vitest';
import { SETTINGS_SCHEMA } from '../app/settings.ts';
import { initialState } from '../app/state.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { groupShortcuts, keyParts } from './helpOverlay.ts';
import { createShortcuts } from './shortcuts.ts';
import { SHORTCUT_GROUPS, type Shortcut } from './types.ts';

const state = initialState({
  settings: defaultValues(SETTINGS_SCHEMA),
  preset: sanitizePreset({}),
  presetOriginId: null,
});
const SHORTCUTS = createShortcuts(() => state);

const row = (id: string, group: Shortcut['group']): Shortcut => ({
  id,
  group,
  label: id,
  keys: id,
  match: { key: id },
  run: () => {},
});

describe('groupShortcuts', () => {
  it('lists every row of the real table exactly once, groups in SHORTCUT_GROUPS order', () => {
    const sections = groupShortcuts(SHORTCUTS);
    expect(sections.flatMap((section) => section.rows)).toHaveLength(SHORTCUTS.length);
    const order = sections.map((section) => SHORTCUT_GROUPS.indexOf(section.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('keeps the table order inside a group and leaves empty groups out', () => {
    const sections = groupShortcuts([row('h', 'App'), row('p', 'Playback'), row('d', 'App')]);
    expect(sections.map(({ group, rows }) => [group, rows.map(({ id }) => id)])).toEqual([
      ['Playback', ['p']],
      ['App', ['h', 'd']],
    ]);
  });
});

describe('keyParts', () => {
  it('splits chords on +', () => {
    expect(keyParts('Shift+P')).toEqual(['Shift', 'P']);
    expect(keyParts('Alt+←')).toEqual(['Alt', '←']);
    expect(keyParts('Space')).toEqual(['Space']);
  });

  it('keeps a lone + as a key', () => {
    expect(keyParts('+')).toEqual(['+']);
    expect(keyParts('Ctrl++')).toEqual(['Ctrl', '+']);
  });

  it('renders every key of the real table without empty parts', () => {
    for (const { keys } of SHORTCUTS) {
      for (const part of keyParts(keys)) expect(part).not.toBe('');
    }
  });
});
