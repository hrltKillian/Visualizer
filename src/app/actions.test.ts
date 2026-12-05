import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../core/store.ts';
import { defaultValues } from '../params/schema.ts';
import type { BuiltinPreset } from '../presets/builtins.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { createActions } from './actions.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';

const builtin = (slug: string, seed: number): BuiltinPreset => ({
  id: `builtin:${slug}`,
  preset: sanitizePreset({ name: slug, seed }),
});

const BUILTINS = [builtin('a', 1), builtin('b', 2), builtin('c', 3)] as const;

function setup(presetOriginId: string | null = 'builtin:a') {
  const store = createStore(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({ name: 'working', seed: 9 }),
      presetOriginId,
    }),
  );
  const fullscreen = { toggle: vi.fn() };
  const actions = createActions({ store, builtins: BUILTINS, fullscreen });
  return { store, actions, fullscreen };
}

describe('preset actions', () => {
  it('applies a builtin by id as a clean copy', () => {
    const { store, actions } = setup();
    store.set({ dirty: true });
    actions.applyPreset('builtin:b');
    const state = store.get();
    expect(state.preset).toEqual(BUILTINS[1].preset);
    expect(state.preset).not.toBe(BUILTINS[1].preset);
    expect(state.presetOriginId).toBe('builtin:b');
    expect(state.dirty).toBe(false);
  });

  it('applies a preset object as a new, unsaved look', () => {
    const { store, actions } = setup();
    const preset = sanitizePreset({ name: 'imported', seed: 42 });
    actions.applyPreset(preset);
    expect(store.get().preset).toEqual(preset);
    expect(store.get().preset).not.toBe(preset);
    expect(store.get().presetOriginId).toBeNull();
  });

  it('ignores unknown ids', () => {
    const { store, actions } = setup();
    const before = store.get();
    actions.applyPreset('builtin:missing');
    expect(store.get()).toBe(before);
  });

  it('cycles the builtins from the current origin, both ways, wrapping', () => {
    const { store, actions } = setup('builtin:c');
    actions.nextPreset();
    expect(store.get().presetOriginId).toBe('builtin:a');
    actions.nextPreset();
    expect(store.get().presetOriginId).toBe('builtin:b');
    actions.prevPreset();
    actions.prevPreset();
    expect(store.get().presetOriginId).toBe('builtin:c');
    expect(store.get().preset.seed).toBe(3);
  });

  it('starts the cycle at either end from a non-builtin origin', () => {
    const next = setup(null);
    next.actions.nextPreset();
    expect(next.store.get().presetOriginId).toBe('builtin:a');
    const prev = setup('user:mine');
    prev.actions.prevPreset();
    expect(prev.store.get().presetOriginId).toBe('builtin:c');
  });

  it('does nothing without builtins', () => {
    const store = createStore(
      initialState({
        settings: defaultValues(SETTINGS_SCHEMA),
        preset: sanitizePreset({}),
        presetOriginId: null,
      }),
    );
    const actions = createActions({ store, builtins: [], fullscreen: { toggle: vi.fn() } });
    const before = store.get();
    actions.nextPreset();
    actions.prevPreset();
    expect(store.get()).toBe(before);
  });

  it('edits through sanitize (invariants kept) and marks the preset dirty', () => {
    const { store, actions } = setup();
    actions.editPreset((preset) => ({ ...preset, name: '  Edited  ', seed: -5 }));
    const { preset, dirty, presetOriginId } = store.get();
    expect(preset.name).toBe('Edited');
    expect(preset.seed).toBe(1);
    expect(dirty).toBe(true);
    expect(presetOriginId).toBe('builtin:a');
  });

  it('hands the edit a copy, so mutating it never touches the stored state', () => {
    const { store, actions } = setup();
    const before = store.get().preset;
    const snapshot = structuredClone(before);
    actions.editPreset((preset) => {
      preset.name = 'mutated';
      preset.post.values.exposure = 0.5;
      return preset;
    });
    expect(before).toEqual(snapshot);
    expect(store.get().preset.name).toBe('mutated');
  });
});

describe('setSetting', () => {
  it('stores valid values', () => {
    const { store, actions } = setup();
    actions.setSetting('quality', 'low');
    actions.setSetting('debug', true);
    expect(store.get().settings.quality).toBe('low');
    expect(store.get().settings.debug).toBe(true);
  });

  it('never stores an invalid value (clamped or back to the default)', () => {
    const { store, actions } = setup();
    actions.setSetting('intensity', 5);
    expect(store.get().settings.intensity).toBe(2);
    actions.setSetting('reactivity', Number.NaN);
    expect(store.get().settings.reactivity).toBe(1);
  });

  it('keeps the settings identity when nothing changes', () => {
    const { store, actions } = setup();
    const before = store.get().settings;
    actions.setSetting('quality', before.quality);
    expect(store.get().settings).toBe(before);
  });
});

describe('view actions', () => {
  it('toggles each ui flag', () => {
    const { store, actions } = setup();
    actions.toggleUi();
    actions.toggleDrawer();
    actions.togglePanel();
    actions.toggleHelp();
    expect(store.get().ui).toEqual({ drawer: true, panel: true, help: true, hidden: true });
    actions.toggleUi();
    expect(store.get().ui.hidden).toBe(false);
  });

  it('closes the topmost overlay first: help, then panel, then drawer', () => {
    const { store, actions } = setup();
    store.set({ ui: { drawer: true, panel: true, help: true, hidden: false } });
    actions.closeOverlay();
    expect(store.get().ui).toMatchObject({ help: false, panel: true, drawer: true });
    actions.closeOverlay();
    expect(store.get().ui).toMatchObject({ help: false, panel: false, drawer: true });
    actions.closeOverlay();
    expect(store.get().ui).toMatchObject({ help: false, panel: false, drawer: false });
    const before = store.get();
    actions.closeOverlay();
    expect(store.get()).toBe(before);
  });

  it('delegates fullscreen to the platform', () => {
    const { actions, fullscreen } = setup();
    actions.toggleFullscreen();
    expect(fullscreen.toggle).toHaveBeenCalledOnce();
  });
});
