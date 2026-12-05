// The only mutators of the store (Phase 1 groups: presets, settings, view).
import type { Store } from '../core/types.ts';
import { sanitizeValues } from '../params/sanitize.ts';
import type { BuiltinPreset } from '../presets/builtins.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import type { Preset } from '../presets/types.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import type { Actions, AppState, UiState } from './types.ts';

export interface ActionsDeps {
  store: Store<AppState>;
  /** Cycled by next/prevPreset, in this order. */
  builtins: readonly BuiltinPreset[];
  fullscreen: { toggle(): void };
}

/** Overlays Escape closes, the topmost first. */
const OVERLAYS = ['help', 'panel', 'drawer'] as const;

export function createActions({ store, builtins, fullscreen }: ActionsDeps): Actions {
  // Copies: the store never aliases a builtin, and edits never mutate the state they read.
  const use = (preset: Preset, presetOriginId: string | null): void => {
    store.set({ preset: structuredClone(preset), presetOriginId, dirty: false });
  };

  const cycle = (step: 1 | -1): void => {
    const count = builtins.length;
    if (count === 0) return;
    const index = builtins.findIndex((builtin) => builtin.id === store.get().presetOriginId);
    // From a user or new preset, next starts at the first builtin and previous at the last.
    const from = index === -1 ? (step === 1 ? -1 : count) : index;
    const next = builtins[(from + step + count) % count] as BuiltinPreset;
    use(next.preset, next.id);
  };

  const setUi = (patch: Partial<UiState>): void => {
    store.set((state) => ({ ui: { ...state.ui, ...patch } }));
  };

  const flip = (key: keyof UiState): void => {
    setUi({ [key]: !store.get().ui[key] });
  };

  return {
    applyPreset(idOrPreset) {
      if (typeof idOrPreset !== 'string') {
        use(idOrPreset, null);
        return;
      }
      // Unknown ids (a user preset deleted meanwhile) leave the working copy untouched.
      const builtin = builtins.find(({ id }) => id === idOrPreset);
      if (builtin) use(builtin.preset, builtin.id);
    },

    nextPreset: () => cycle(1),
    prevPreset: () => cycle(-1),

    editPreset(edit) {
      const edited = sanitizePreset(edit(structuredClone(store.get().preset)));
      store.set({ preset: edited, dirty: true });
    },

    setSetting(key, value) {
      const { settings } = store.get();
      const next = sanitizeValues(SETTINGS_SCHEMA, { ...settings, [key]: value });
      // Unchanged settings keep their identity: subscribers of the whole object stay quiet.
      if (Object.is(next[key], settings[key])) return;
      store.set({ settings: next });
    },

    toggleUi: () => flip('hidden'),
    toggleDrawer: () => flip('drawer'),
    togglePanel: () => flip('panel'),
    toggleHelp: () => flip('help'),

    closeOverlay() {
      const { ui } = store.get();
      const open = OVERLAYS.find((key) => ui[key]);
      if (open) setUi({ [open]: false });
    },

    toggleFullscreen: () => fullscreen.toggle(),
  };
}
