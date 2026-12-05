import { describe, expect, it, vi } from 'vitest';
import { SETTINGS_SCHEMA } from '../../app/settings.ts';
import { initialState } from '../../app/state.ts';
import type { Actions, AppState } from '../../app/types.ts';
import { createStore } from '../../core/store.ts';
import { defaultValues } from '../../params/schema.ts';
import type { ParamDef, ParamValue } from '../../params/types.ts';
import { sanitizePreset } from '../../presets/sanitize.ts';
import type { PanelApi } from '../types.ts';
import { mountSettingsSection, PANEL_SETTINGS } from './settingsSection.ts';

interface Row {
  def: ParamDef;
  get: () => ParamValue;
  set: (value: ParamValue, last: boolean) => void;
}

/** Records what a section builds; folders share the recorder (one flat list of rows). */
function fakePanel() {
  const rows: Row[] = [];
  const folders: { title: string; expanded: boolean | undefined }[] = [];
  const calls = { refresh: 0, dispose: 0 };
  const api: PanelApi = {
    folder(title, options) {
      folders.push({ title, expanded: options?.expanded });
      return api;
    },
    param: (def, get, set) => rows.push({ def, get, set }),
    modulation: () => {},
    color: () => {},
    button: () => {},
    buttons: () => {},
    monitor: () => {},
    refresh: () => calls.refresh++,
    clear: () => {},
    dispose: () => calls.dispose++,
  };
  return { api, rows, folders, calls };
}

function setup() {
  const store = createStore<AppState>(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({}),
      presetOriginId: null,
    }),
  );
  const actions = { setSetting: vi.fn() } as unknown as Actions;
  return { store, actions, panel: fakePanel() };
}

describe('mountSettingsSection', () => {
  it('builds one row per setting but debug, in schema order, from the schema defs', () => {
    const { store, actions, panel } = setup();
    mountSettingsSection(panel.api, { store, actions });
    expect(panel.folders).toEqual([{ title: 'Settings', expanded: true }]);
    expect(PANEL_SETTINGS).not.toContain('debug');
    expect(PANEL_SETTINGS).toHaveLength(Object.keys(SETTINGS_SCHEMA).length - 1);
    expect(panel.rows.map((row) => row.def)).toEqual(
      PANEL_SETTINGS.map((key) => SETTINGS_SCHEMA[key]),
    );
  });

  it('reads the live settings and writes through setSetting', () => {
    const { store, actions, panel } = setup();
    mountSettingsSection(panel.api, { store, actions });
    const volume = panel.rows[PANEL_SETTINGS.indexOf('volume')];
    expect(volume?.get()).toBe(SETTINGS_SCHEMA.volume.default);
    store.set((state) => ({ settings: { ...state.settings, volume: 0.3 } }));
    expect(volume?.get()).toBe(0.3);
    volume?.set(0.6, false);
    expect(actions.setSetting).toHaveBeenCalledWith('volume', 0.6);
  });

  it('refreshes on settings changes made elsewhere, and only then', () => {
    const { store, actions, panel } = setup();
    mountSettingsSection(panel.api, { store, actions });
    store.set({ position: 12 });
    expect(panel.calls.refresh).toBe(0);
    store.set((state) => ({ settings: { ...state.settings, avOffsetMs: 20 } }));
    expect(panel.calls.refresh).toBe(1);
  });

  it('can start collapsed, and unmounts cleanly', () => {
    const { store, actions, panel } = setup();
    const unmount = mountSettingsSection(panel.api, { store, actions }, { expanded: false });
    expect(panel.folders[0]?.expanded).toBe(false);
    unmount();
    expect(panel.calls.dispose).toBe(1);
    store.set((state) => ({ settings: { ...state.settings, speed: 0.5 } }));
    expect(panel.calls.refresh).toBe(0);
  });
});
