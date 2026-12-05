import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedPalette } from '../color/types.ts';
import { createStore } from '../core/store.ts';
import { createDemoTrack } from '../features/demoTimeline.ts';
import { autoProfile, PROFILES } from '../features/profiles.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import type { Preset } from '../presets/types.ts';
import { createBindings, EDIT_CROSSFADE_S } from './bindings.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';

const TIMELINE = createDemoTrack(8).timeline;
const COVER: ResolvedPalette = {
  stops: ['#000000', '#336699', '#ffffff'],
  background: '#010101',
  accent: '#ff8800',
};

function withPalette(preset: Preset, libraryId: string): Preset {
  return sanitizePreset({ ...preset, palette: { ...preset.palette, libraryId } });
}

/** Lets the bindings' promise handlers run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(apply: () => Promise<void> = async () => undefined) {
  const store = createStore(
    initialState({
      settings: { ...defaultValues(SETTINGS_SCHEMA), profile: 'electronic' },
      preset: sanitizePreset({ name: 'boot', palette: { libraryId: 'ice' } }),
      presetOriginId: null,
    }),
  );
  const engine = {
    apply: vi.fn(apply),
    setPalette: vi.fn(),
    setQuality: vi.fn(async () => undefined),
  };
  const sampler = { setProfile: vi.fn() };
  const setProperty = vi.fn();
  const bindings = createBindings({
    store,
    engine,
    track: { sampler, timeline: TIMELINE, profile: PROFILES.electronic },
    accentTarget: { style: { setProperty } },
  });
  return { store, engine, sampler, setProperty, bindings };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createBindings', () => {
  it('pushes the current look at once, cut in (no crossfade, no palette fade)', () => {
    const { store, engine, setProperty } = setup();
    expect(engine.apply).toHaveBeenCalledExactlyOnceWith(store.get().preset, 0);
    expect(engine.setPalette).toHaveBeenCalledOnce();
    const [palette, fade] = engine.setPalette.mock.calls[0] ?? [];
    expect(palette?.accent).toBe('#5fd4f0');
    expect(fade).toBe(0);
    expect(setProperty).toHaveBeenCalledExactlyOnceWith('--accent', '#5fd4f0');
  });

  it('crossfades preset switches with the engine default and edits faster', () => {
    const { store, engine } = setup();
    const next = sanitizePreset({ name: 'next', seed: 7 });
    store.set({ preset: next, dirty: false });
    expect(engine.apply).toHaveBeenLastCalledWith(next, undefined);
    const edited = sanitizePreset({ ...next, name: 'edited' });
    store.set({ preset: edited, dirty: true });
    expect(engine.apply).toHaveBeenLastCalledWith(edited, EDIT_CROSSFADE_S);
  });

  it('pushes the palette only when its colours change', () => {
    const { store, engine, setProperty } = setup();
    const renamed = sanitizePreset({ ...store.get().preset, name: 'renamed' });
    store.set({ preset: renamed });
    expect(engine.setPalette).toHaveBeenCalledOnce();

    store.set({ preset: withPalette(renamed, 'aurora') });
    expect(engine.setPalette).toHaveBeenCalledTimes(2);
    expect(engine.setPalette.mock.calls[1]?.[1]).toBeUndefined();
    expect(setProperty).toHaveBeenLastCalledWith('--accent', '#3ef0a8');
  });

  it('follows the cover palette when the preset uses it', () => {
    const { store, engine, setProperty } = setup();
    const preset = store.get().preset;
    store.set({
      preset: sanitizePreset({ ...preset, palette: { ...preset.palette, source: 'cover' } }),
    });
    // No cover yet: the library palette stands in, nothing new to show.
    expect(engine.setPalette).toHaveBeenCalledOnce();
    store.set({ coverPalette: COVER });
    expect(engine.setPalette).toHaveBeenLastCalledWith(COVER, undefined);
    expect(setProperty).toHaveBeenLastCalledWith('--accent', COVER.accent);
  });

  it('forwards quality changes to the engine', () => {
    const { store, engine } = setup();
    store.set({ settings: { ...store.get().settings, quality: 'medium' } });
    expect(engine.setQuality).toHaveBeenCalledExactlyOnceWith('medium');
  });

  it('re-resolves the profile against the current track and hands it to its sampler', () => {
    const { store, sampler, bindings } = setup();
    expect(bindings.profile()).toBe(PROFILES.electronic);
    store.set({ settings: { ...store.get().settings, profile: 'calm' } });
    expect(sampler.setProfile).toHaveBeenLastCalledWith(PROFILES.calm);
    expect(bindings.profile()).toBe(PROFILES.calm);

    const next = { setProfile: vi.fn() };
    const timeline = createDemoTrack(4, 100).timeline;
    bindings.setTrack({ sampler: next, timeline, profile: PROFILES.calm });
    store.set({ settings: { ...store.get().settings, profile: 'auto' } });
    expect(sampler.setProfile).toHaveBeenCalledOnce();
    expect(next.setProfile).toHaveBeenCalledExactlyOnceWith(autoProfile(timeline));
    expect(bindings.profile()).toEqual(autoProfile(timeline));
  });

  it('swallows superseded builds and reports real failures', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setup(() => Promise.reject(new DOMException('superseded', 'AbortError')));
    await settle();
    expect(error).not.toHaveBeenCalled();
    const failure = new Error('compile failed');
    setup(() => Promise.reject(failure));
    await settle();
    expect(error).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it('stops following the store once disposed', () => {
    const { store, engine, sampler, bindings } = setup();
    bindings.dispose();
    store.set({
      preset: sanitizePreset({ name: 'late' }),
      settings: { ...store.get().settings, quality: 'low', profile: 'calm' },
    });
    expect(engine.apply).toHaveBeenCalledOnce();
    expect(engine.setQuality).not.toHaveBeenCalled();
    expect(sampler.setProfile).not.toHaveBeenCalled();
  });
});
