import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../core/store.ts';
import type { Tick } from '../core/types.ts';
import type { FeatureFrame } from '../features/types.ts';
import { defaultValues } from '../params/schema.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import { createPlayerSync, quantizePosition } from './playerSync.ts';
import { SETTINGS_SCHEMA } from './settings.ts';
import { initialState } from './state.ts';
import type { FrameHook, Status } from './types.ts';

const FRAME = {} as FeatureFrame;
const tick = (time: number, playing = true): Tick => ({
  time,
  dt: 1 / 60,
  frame: 0,
  seeked: false,
  playing,
});

function setup(status: Status = 'ready') {
  const store = createStore({
    ...initialState({
      settings: { ...defaultValues(SETTINGS_SCHEMA), volume: 0.6 },
      preset: sanitizePreset({}),
      presetOriginId: null,
    }),
    status,
  });
  let emit: (playing: boolean) => void = () => undefined;
  const player = {
    paused: true,
    media: 0,
    mediaTime: () => player.media,
    setVolume: vi.fn(),
    onPlayingChange: vi.fn((cb: (playing: boolean) => void) => {
      emit = cb;
      return () => {
        emit = () => undefined;
      };
    }),
  };
  const hooks: FrameHook[] = [];
  const frameStep = {
    addHook: (hook: FrameHook) => {
      hooks.push(hook);
      return () => hooks.splice(hooks.indexOf(hook), 1);
    },
  };
  const dispose = createPlayerSync({ store, player, frameStep });
  const step = (time: number, playing = true): void => {
    for (const hook of hooks) hook(tick(time, playing), FRAME);
  };
  return { store, player, step, dispose, hooks, emit: (playing: boolean) => emit(playing) };
}

describe('quantizePosition', () => {
  it('floors to the quarter second and never goes negative', () => {
    expect(quantizePosition(12.74)).toBe(12.5);
    expect(quantizePosition(12.75)).toBe(12.75);
    expect(quantizePosition(-0.02)).toBe(0);
  });
});

describe('createPlayerSync', () => {
  it('mirrors play/pause events while a track is ready, clearing autoplayBlocked on play', () => {
    const { store, emit } = setup();
    store.set({ playing: false, autoplayBlocked: true });
    emit(true);
    expect(store.get()).toMatchObject({ playing: true, autoplayBlocked: false });
    store.set({ autoplayBlocked: true });
    emit(false);
    expect(store.get()).toMatchObject({ playing: false, autoplayBlocked: true });
  });

  it('leaves `playing` to the demo while loading or unloading', () => {
    const { store, emit } = setup('loading');
    emit(false);
    expect(store.get().playing).toBe(true);
  });

  it('reads the player once the session turns ready (play may have run while loading)', () => {
    const { store, player } = setup('loading');
    player.paused = false;
    store.set({ playing: false, status: 'ready' });
    expect(store.get().playing).toBe(true);

    const blocked = setup('loading');
    blocked.store.set({ status: 'ready' });
    expect(blocked.store.get().playing).toBe(false);
  });

  it('publishes the heard position at 4 Hz, only when the quarter second changes', () => {
    const { store, step } = setup();
    const writes = vi.fn();
    store.select((state) => state.position, writes);
    for (let frame = 0; frame <= 60; frame++) step(10 + frame / 60);
    expect(store.get().position).toBe(11);
    expect(writes.mock.calls.map(([position]) => position)).toEqual([10, 10.25, 10.5, 10.75, 11]);
  });

  it('publishes the exact media time while paused, not the latency-shifted heard time', () => {
    const { store, player, step } = setup();
    // Paused after a seek to 0:30 (or at the end of a 30 s track): heard = 30 - latency.
    player.media = 30;
    step(29.988, false);
    expect(store.get().position).toBe(30);
  });

  it('publishes no position without a ready track', () => {
    const { store, step } = setup('idle');
    step(42);
    expect(store.get().position).toBe(0);
  });

  it('applies the volume at once, then follows the volume setting and mute', () => {
    const { store, player } = setup();
    expect(player.setVolume).toHaveBeenLastCalledWith(0.6);
    store.set({ muted: true });
    expect(player.setVolume).toHaveBeenLastCalledWith(0);
    store.set({ settings: { ...store.get().settings, volume: 0.3 } });
    store.set({ muted: false });
    expect(player.setVolume).toHaveBeenLastCalledWith(0.3);
    // Muted volume changes are inaudible: no call while the gain stays 0.
    expect(player.setVolume).toHaveBeenCalledTimes(3);
  });

  it('stops everything on dispose', () => {
    const { store, player, step, dispose, emit, hooks } = setup();
    dispose();
    emit(false);
    step(30);
    store.set({ muted: true });
    expect(store.get()).toMatchObject({ playing: true, position: 0 });
    expect(player.setVolume).toHaveBeenCalledOnce();
    expect(hooks).toEqual([]);
  });
});
