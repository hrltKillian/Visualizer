import { describe, expect, it } from 'vitest';
import { SETTINGS_SCHEMA } from '../../app/settings.ts';
import { defaultValues } from '../../params/schema.ts';
import { panelLayout } from './panelHost.ts';

const ui = { drawer: false, panel: false, help: false, hidden: false };
const settings = defaultValues(SETTINGS_SCHEMA);

describe('panelLayout', () => {
  it('has no pane while the panel is closed and debug is off', () => {
    expect(panelLayout({ ui, settings })).toBe('closed');
  });

  it('shows Settings when the panel opens, Debug when debug is on, both together', () => {
    const open = { ...ui, panel: true };
    const debug = { ...settings, debug: true };
    expect(panelLayout({ ui: open, settings })).toBe('settings');
    expect(panelLayout({ ui, settings: debug })).toBe('debug');
    expect(panelLayout({ ui: open, settings: debug })).toBe('settings+debug');
  });

  it('ignores the other UI flags', () => {
    expect(panelLayout({ ui: { ...ui, help: true, hidden: true, drawer: true }, settings })).toBe(
      'closed',
    );
  });
});
