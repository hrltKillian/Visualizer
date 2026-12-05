import { describe, expect, it } from 'vitest';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';

describe('initialState', () => {
  it('boots idle, playing the demo, with every overlay closed', () => {
    const settings = defaultValues(SETTINGS_SCHEMA);
    const preset = sanitizePreset({ name: 'Boot' });
    const state = initialState({ settings, preset, presetOriginId: 'builtin:boot' });

    expect(state).toEqual({
      status: 'idle',
      load: { id: 0, kind: null, step: null, progress: 0 },
      error: null,
      track: null,
      analysis: null,
      playing: true,
      autoplayBlocked: false,
      muted: false,
      position: 0,
      preset,
      presetOriginId: 'builtin:boot',
      dirty: false,
      settings,
      coverPalette: null,
      queue: [],
      history: [],
      backend: { status: 'unknown' },
      exporting: false,
      ui: { drawer: false, panel: false, help: false, hidden: false },
      toasts: [],
    });
    expect(state.preset).toBe(preset);
    expect(state.settings).toBe(settings);
  });
});
