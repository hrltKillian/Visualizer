// Settings folder of the panel: one row per user setting, generated from SETTINGS_SCHEMA.
import { SETTINGS_SCHEMA, type Settings } from '../../app/settings.ts';
import type { Actions, AppState } from '../../app/types.ts';
import type { Store } from '../../core/types.ts';
import type { PanelApi } from '../types.ts';

export interface SettingsSectionDeps {
  store: Store<AppState>;
  actions: Actions;
}

/** Every setting but `debug`, which has its own key (D) and summons the pane by itself. */
export const PANEL_SETTINGS = (Object.keys(SETTINGS_SCHEMA) as (keyof Settings)[]).filter(
  (key) => key !== 'debug',
);

export function mountSettingsSection(
  panel: PanelApi,
  { store, actions }: SettingsSectionDeps,
  { expanded = true }: { expanded?: boolean } = {},
): () => void {
  const root = panel.folder('Settings', { expanded });

  const row = <K extends keyof Settings>(key: K): void => {
    root.param(
      SETTINGS_SCHEMA[key],
      () => store.get().settings[key],
      // Rows only offer the schema's values, and setSetting sanitizes anyway.
      (value) => actions.setSetting(key, value as Settings[K]),
    );
  };
  for (const key of PANEL_SETTINGS) row(key);

  // Shortcuts (volume, AV offset) and the transport change settings too: rows re-read on refresh.
  const unsubscribe = store.select(
    (state) => state.settings,
    () => root.refresh(),
  );

  return () => {
    unsubscribe();
    root.dispose();
  };
}
