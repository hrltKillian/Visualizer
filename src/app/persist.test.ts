import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorage, type StorageBackend } from '../core/storage.ts';
import { createStore } from '../core/store.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { persistSettings, restoreSettings, SETTINGS_KEY } from './persist.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';

const DEFAULTS = defaultValues(SETTINGS_SCHEMA);
const FULL_KEY = `viz:v1:${SETTINGS_KEY}`;

function setup(items: Record<string, string> = {}) {
  const backend = new Map(Object.entries(items));
  const memory: StorageBackend = {
    getItem: (key) => backend.get(key) ?? null,
    setItem: (key, value) => {
      backend.set(key, value);
    },
    removeItem: (key) => {
      backend.delete(key);
    },
  };
  const storage = createStorage({ backend: memory, namespace: 'viz:v1', onError: vi.fn() });
  const store = createStore(
    initialState({ settings: DEFAULTS, preset: sanitizePreset({}), presetOriginId: null }),
  );
  const saved = (): unknown => {
    const raw = backend.get(FULL_KEY);
    return raw === undefined ? undefined : JSON.parse(raw);
  };
  return { storage, store, saved };
}

describe('restoreSettings', () => {
  it('gives the defaults when nothing is saved', () => {
    expect(restoreSettings(setup().storage)).toEqual(DEFAULTS);
  });

  it('gives the defaults for unreadable JSON or a non-object', () => {
    expect(restoreSettings(setup({ [FULL_KEY]: '{oops' }).storage)).toEqual(DEFAULTS);
    expect(restoreSettings(setup({ [FULL_KEY]: '"loud"' }).storage)).toEqual(DEFAULTS);
  });

  it('keeps valid values and repairs the rest key by key', () => {
    const stored = JSON.stringify({
      volume: 0.3,
      quality: 'low',
      avOffsetMs: 9000,
      profile: 'polka',
      retired: true,
    });
    expect(restoreSettings(setup({ [FULL_KEY]: stored }).storage)).toEqual({
      ...DEFAULTS,
      volume: 0.3,
      quality: 'low',
      avOffsetMs: 250,
    });
  });
});

describe('persistSettings', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the latest settings once, after the delay', () => {
    const { storage, store, saved } = setup();
    persistSettings(store, storage, { delayMs: 500 });
    store.set({ settings: { ...DEFAULTS, volume: 0.4 } });
    vi.advanceTimersByTime(300);
    store.set({ settings: { ...DEFAULTS, volume: 0.5 } });
    vi.advanceTimersByTime(499);
    expect(saved()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(saved()).toEqual({ ...DEFAULTS, volume: 0.5 });
  });

  it('ignores state changes outside the settings', () => {
    const { storage, store, saved } = setup();
    persistSettings(store, storage);
    store.set({ muted: true, position: 12 });
    vi.runAllTimers();
    expect(saved()).toBeUndefined();
  });

  it('flushes a pending write at once', () => {
    const { storage, store, saved } = setup();
    const persistence = persistSettings(store, storage);
    store.set({ settings: { ...DEFAULTS, debug: true } });
    persistence.flush();
    expect(saved()).toEqual({ ...DEFAULTS, debug: true });
  });

  it('round-trips through restoreSettings', () => {
    const { storage, store } = setup();
    const persistence = persistSettings(store, storage);
    const settings = { ...DEFAULTS, profile: 'calm' as const, speed: 1.5 };
    store.set({ settings });
    persistence.flush();
    expect(restoreSettings(storage)).toEqual(settings);
  });

  it('keeps a visit-only override (?debug) out of storage until the user changes it', () => {
    const { storage, store, saved } = setup();
    store.set({ settings: { ...DEFAULTS, debug: true } });
    const persistence = persistSettings(store, storage, { visitOnly: { debug: false } });
    store.set((state) => ({ settings: { ...state.settings, volume: 0.3 } }));
    persistence.flush();
    expect(saved()).toEqual({ ...DEFAULTS, volume: 0.3, debug: false });

    // D twice: the user chose debug on, so it is saved from now on.
    store.set((state) => ({ settings: { ...state.settings, debug: false } }));
    store.set((state) => ({ settings: { ...state.settings, debug: true } }));
    persistence.flush();
    expect(saved()).toEqual({ ...DEFAULTS, volume: 0.3, debug: true });
  });

  it('writes a pending change on dispose, then stops', () => {
    const { storage, store, saved } = setup();
    const persistence = persistSettings(store, storage);
    store.set({ settings: { ...DEFAULTS, volume: 0.2 } });
    persistence.dispose();
    expect(saved()).toEqual({ ...DEFAULTS, volume: 0.2 });
    store.set({ settings: { ...DEFAULTS, volume: 0.9 } });
    vi.runAllTimers();
    expect(saved()).toEqual({ ...DEFAULTS, volume: 0.2 });
  });
});
