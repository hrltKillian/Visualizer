// Player ↔ store, both ways: play/pause events and the heard position flow into the state; the
// volume setting and the mute flag flow into the player. Actions command the player, never this.
import type { Player } from '../audio/types.ts';
import type { Store, Unsubscribe } from '../core/types.ts';
import type { AppState, FrameStep } from './types.ts';

export interface PlayerSyncDeps {
  store: Store<AppState>;
  player: Pick<Player, 'onPlayingChange' | 'paused' | 'setVolume' | 'mediaTime'>;
  frameStep: Pick<FrameStep, 'addHook'>;
}

/** The UI's clock resolution: 4 writes per second while playing, none while paused. */
export const POSITION_STEP_S = 0.25;

/** Floored, so the elapsed time shown never runs ahead of the heard audio. */
export function quantizePosition(time: number): number {
  return Math.max(0, Math.floor(time / POSITION_STEP_S) * POSITION_STEP_S);
}

const isReady = (state: Readonly<AppState>): boolean => state.status === 'ready';
/** Mute is volume 0 for the player (the volume setting itself is kept). */
const gainOf = (state: Readonly<AppState>): number => (state.muted ? 0 : state.settings.volume);

/** Returns the dispose function. */
export function createPlayerSync({ store, player, frameStep }: PlayerSyncDeps): () => void {
  const disposers: Unsubscribe[] = [
    // Outside 'ready' the player is loading or unloading: `playing` belongs to the demo then.
    player.onPlayingChange((playing) => {
      if (!isReady(store.get())) return;
      store.set(playing ? { playing, autoplayBlocked: false } : { playing });
    }),
    // A play() resolved before the session switched to 'ready' fired while it was still loading.
    store.select(isReady, (ready) => {
      if (ready) store.set({ playing: !player.paused });
    }),
    frameStep.addHook((tick) => {
      const state = store.get();
      if (!isReady(state)) return;
      // Paused (or ended), nothing is heard: the exact media time, not the latency-shifted heard
      // time, or a seek to 0:30 and the end of the track would read a second short.
      const position = quantizePosition(tick.playing ? tick.time : player.mediaTime());
      if (position !== state.position) store.set({ position });
    }),
    store.select(gainOf, (gain) => player.setVolume(gain)),
  ];
  player.setVolume(gainOf(store.get()));

  return () => {
    for (const dispose of disposers) dispose();
  };
}
