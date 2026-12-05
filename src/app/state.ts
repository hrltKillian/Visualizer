// The application state at boot: nothing loaded, the demo playing under the given look.
import type { Preset } from '../presets/types.ts';
import type { Settings } from './settings.ts';
import { type AppState, NO_LOAD } from './types.ts';

export interface InitialStateOptions {
  settings: Settings;
  preset: Preset;
  presetOriginId: string | null;
}

export function initialState({ settings, preset, presetOriginId }: InitialStateOptions): AppState {
  return {
    status: 'idle',
    load: NO_LOAD,
    error: null,
    track: null,
    analysis: null,
    // The landing screen animates the demo timeline, so the clock runs from the start.
    playing: true,
    autoplayBlocked: false,
    muted: false,
    position: 0,
    preset,
    presetOriginId,
    dirty: false,
    settings,
    coverPalette: null,
    queue: [],
    history: [],
    backend: { status: 'unknown' },
    exporting: false,
    ui: { drawer: false, panel: false, help: false, hidden: false },
    toasts: [],
  };
}
