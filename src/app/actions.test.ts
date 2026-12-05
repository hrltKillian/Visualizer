import { describe, expect, it, vi } from 'vitest';
import { ERROR_TEXT } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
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

function fakeSession() {
  return { load: vi.fn(async () => undefined), cancel: vi.fn(), retry: vi.fn() };
}

function fakeBackend() {
  return { refresh: vi.fn(async () => {}), deleteTrack: vi.fn(async (_id: VideoId) => {}) };
}

function fakePlayer() {
  return {
    paused: true,
    duration: 200,
    mediaTime: vi.fn(() => 50),
    play: vi.fn(async () => true),
    pause: vi.fn(),
    seek: vi.fn(),
  };
}

function setup(presetOriginId: string | null = 'builtin:a') {
  const store = createStore(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({ name: 'working', seed: 9 }),
      presetOriginId,
    }),
  );
  const fullscreen = { toggle: vi.fn() };
  const session = fakeSession();
  const player = fakePlayer();
  const backend = fakeBackend();
  const actions = createActions({
    store,
    builtins: BUILTINS,
    fullscreen,
    session,
    player,
    backend,
  });
  return { store, actions, fullscreen, session, player, backend };
}

/** A track loaded and analysed: playback actions drive the player. */
function setupReady() {
  const context = setup();
  context.store.set({ status: 'ready' });
  return context;
}

/** Lets promise handlers run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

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
    const actions = createActions({
      store,
      builtins: [],
      fullscreen: { toggle: vi.fn() },
      session: fakeSession(),
      player: fakePlayer(),
      backend: fakeBackend(),
    });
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

  it('with no overlay open, Escape cancels a running load', () => {
    const { store, actions, session } = setup();
    store.set({
      status: 'loading',
      ui: { drawer: true, panel: false, help: false, hidden: false },
    });
    actions.closeOverlay();
    expect(session.cancel).not.toHaveBeenCalled();
    actions.closeOverlay();
    expect(session.cancel).toHaveBeenCalledOnce();
  });

  it('with no overlay open, Escape dismisses the error card', () => {
    const { store, actions } = setup();
    store.set({ status: 'error', error: { code: 'DECODE_FAILED' } });
    actions.closeOverlay();
    expect(store.get()).toMatchObject({ status: 'idle', error: null });
  });

  it('Escape does nothing else while idle or playing', () => {
    for (const status of ['idle', 'ready'] as const) {
      const { store, actions, session } = setup();
      store.set({ status });
      const before = store.get();
      actions.closeOverlay();
      expect(store.get()).toBe(before);
      expect(session.cancel).not.toHaveBeenCalled();
    }
  });

  it('delegates fullscreen to the platform', () => {
    const { actions, fullscreen } = setup();
    actions.toggleFullscreen();
    expect(fullscreen.toggle).toHaveBeenCalledOnce();
  });

  it('dismisses a toast by id', () => {
    const { store, actions } = setup();
    store.set({
      toasts: [
        { id: 1, title: 'a' },
        { id: 2, title: 'b' },
      ],
    });
    actions.dismissToast(1);
    expect(store.get().toasts).toEqual([{ id: 2, title: 'b' }]);
  });

  it('notify raises the toast for an error code', () => {
    const { store, actions } = setup();
    actions.notify('PLAYLIST_ONLY');
    expect(store.get().toasts.map((toast) => toast.title)).toEqual([
      ERROR_TEXT.PLAYLIST_ONLY.title,
    ]);
  });
});

describe('load actions', () => {
  it('delegates load, cancel and retry to the session', () => {
    const { actions, session } = setup();
    const source = { kind: 'file', file: {} as File } as const;
    actions.load(source);
    actions.cancelLoad();
    actions.retryLoad();
    expect(session.load).toHaveBeenCalledExactlyOnceWith(source);
    expect(session.cancel).toHaveBeenCalledOnce();
    expect(session.retry).toHaveBeenCalledOnce();
  });

  it('dismisses the error back to the landing screen', () => {
    const { store, actions } = setup();
    store.set({ status: 'error', error: { code: 'UNSUPPORTED_FILE' } });
    actions.dismissError();
    expect(store.get()).toMatchObject({ status: 'idle', error: null });
  });
});

describe('togglePlay', () => {
  it('freezes and resumes the demo without a track, leaving the player alone', () => {
    const { store, actions, player } = setup();
    actions.togglePlay();
    expect(store.get().playing).toBe(false);
    actions.togglePlay();
    expect(store.get().playing).toBe(true);
    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();
  });

  it('plays a paused track and records the autoplay verdict', async () => {
    const { store, actions, player } = setupReady();
    player.play.mockResolvedValueOnce(false);
    actions.togglePlay();
    await settle();
    expect(store.get().autoplayBlocked).toBe(true);
    actions.togglePlay();
    await settle();
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(store.get().autoplayBlocked).toBe(false);
  });

  it('pauses a playing track; `playing` itself follows the player events', () => {
    const { store, actions, player } = setupReady();
    player.paused = false;
    actions.togglePlay();
    expect(player.pause).toHaveBeenCalledOnce();
    expect(player.play).not.toHaveBeenCalled();
    expect(store.get().playing).toBe(true);
  });
});

describe('seek', () => {
  it('seeks the player, clamped to the track, and shows the position at once', () => {
    const { store, actions, player } = setupReady();
    actions.seek(42.5);
    expect(player.seek).toHaveBeenLastCalledWith(42.5);
    expect(store.get().position).toBe(42.5);
    actions.seek(-3);
    expect(player.seek).toHaveBeenLastCalledWith(0);
    actions.seek(900);
    expect(player.seek).toHaveBeenLastCalledWith(200);
    expect(store.get().position).toBe(200);
  });

  it('seeks relative to the media time', () => {
    const { actions, player } = setupReady();
    actions.seekBy(5);
    expect(player.seek).toHaveBeenLastCalledWith(55);
    actions.seekBy(-30);
    expect(player.seek).toHaveBeenLastCalledWith(20);
    player.mediaTime.mockReturnValue(190);
    actions.seekBy(30);
    expect(player.seek).toHaveBeenLastCalledWith(200);
  });

  it('does nothing without a track', () => {
    const { store, actions, player } = setup();
    actions.seek(10);
    actions.seekBy(5);
    expect(player.seek).not.toHaveBeenCalled();
    expect(store.get().position).toBe(0);
  });
});

describe('volume and AV offset', () => {
  it('sets the volume through the settings schema', () => {
    const { store, actions } = setup();
    actions.setVolume(0.25);
    expect(store.get().settings.volume).toBe(0.25);
    actions.setVolume(3);
    expect(store.get().settings.volume).toBe(1);
  });

  it('unmutes when the volume goes above zero, not at zero', () => {
    const { store, actions } = setup();
    store.set({ muted: true });
    actions.setVolume(0);
    expect(store.get().muted).toBe(true);
    actions.setVolume(0.5);
    expect(store.get().muted).toBe(false);
  });

  it('unmutes from every volume writer: the panel row (setSetting) and the arrows', () => {
    const { store, actions } = setup();
    store.set({ muted: true });
    actions.setSetting('volume', 0.4);
    expect(store.get().muted).toBe(false);
    // Up at full volume leaves the setting unchanged, yet still leaves mute.
    actions.setSetting('volume', 1);
    store.set({ muted: true });
    actions.nudgeVolume(0.05);
    expect(store.get().muted).toBe(false);
    // Other settings never touch mute.
    store.set({ muted: true });
    actions.setSetting('avOffsetMs', 30);
    expect(store.get().muted).toBe(true);
  });

  it('nudges the volume from the current setting, within 0..1', () => {
    const { store, actions } = setup();
    actions.setVolume(0.5);
    actions.nudgeVolume(0.05);
    expect(store.get().settings.volume).toBeCloseTo(0.55, 12);
    actions.nudgeVolume(-1);
    expect(store.get().settings.volume).toBe(0);
  });

  it('toggles mute without touching the volume setting', () => {
    const { store, actions } = setup();
    const { volume } = store.get().settings;
    actions.toggleMute();
    expect(store.get().muted).toBe(true);
    actions.toggleMute();
    expect(store.get().muted).toBe(false);
    expect(store.get().settings.volume).toBe(volume);
  });

  it('nudges the AV offset in ms, clamped to the schema range', () => {
    const { store, actions } = setup();
    actions.nudgeAvOffset(10);
    actions.nudgeAvOffset(10);
    expect(store.get().settings.avOffsetMs).toBe(20);
    actions.nudgeAvOffset(-1000);
    expect(store.get().settings.avOffsetMs).toBe(-250);
  });
});

describe('history actions', () => {
  it('deleteHistory deletes the cached track through the backend', () => {
    const { actions, backend } = setup();
    const id = 'dQw4w9WgXcQ' as VideoId;
    actions.deleteHistory(id);
    expect(backend.deleteTrack).toHaveBeenCalledWith(id);
  });

  it('refreshBackend re-reads health and history', () => {
    const { actions, backend } = setup();
    actions.refreshBackend();
    expect(backend.refresh).toHaveBeenCalledTimes(1);
  });
});
