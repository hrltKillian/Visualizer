// Settings persistence: restored once at boot, then written (debounced) whenever they change.
// Presets join in Phase 4; storage failures are reported by the storage itself (STORAGE_FULL).

import { debounce } from '../core/debounce.ts';
import type { KeyValueStorage } from '../core/storage.ts';
import type { Store } from '../core/types.ts';
import { sanitizeValues } from '../params/sanitize.ts';
import { SETTINGS_SCHEMA, type Settings } from './settings.ts';
import type { AppState } from './types.ts';

export const SETTINGS_KEY = 'settings';

export interface Persistence {
  /** Writes a pending change now (pagehide). */
  flush(): void;
  /** Writes a pending change, then stops following the store. */
  dispose(): void;
}

/** The saved settings, sanitized key by key: missing, unknown or invalid values get the default. */
export function restoreSettings(storage: KeyValueStorage): Settings {
  return sanitizeValues(
    SETTINGS_SCHEMA,
    storage.read(SETTINGS_KEY, (raw) => raw),
  );
}

export interface PersistOptions {
  /** Default 500 ms. */
  delayMs?: number;
  /**
   * Settings forced for this visit only (`?debug`), mapped to their saved values: those are
   * written instead, until the user changes the setting (it is then theirs, saved like the rest).
   */
  visitOnly?: Partial<Settings>;
}

/** Saves state.settings `delayMs` after the last change, so a dragged slider writes once. */
export function persistSettings(
  store: Store<AppState>,
  storage: KeyValueStorage,
  { delayMs = 500, visitOnly = {} }: PersistOptions = {},
): Persistence {
  const boot = store.get().settings;
  const kept: Partial<Settings> = { ...visitOnly };
  const save = debounce((settings: Settings) => {
    storage.write(SETTINGS_KEY, { ...settings, ...kept });
  }, delayMs);
  // Every change is seen here (the write is debounced): a toggle and back still releases.
  const unsubscribe = store.select(
    (state) => state.settings,
    (settings) => {
      for (const key of Object.keys(kept) as (keyof Settings)[]) {
        if (!Object.is(settings[key], boot[key])) delete kept[key];
      }
      save(settings);
    },
  );
  return {
    flush: save.flush,
    dispose() {
      unsubscribe();
      save.flush();
    },
  };
}
