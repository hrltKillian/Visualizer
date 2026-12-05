// The only mutators of the store (presets, settings, view, playback, history). Playback commands
// go to the session and the player, whose events come back through playerSync; history commands
// go to the backend.
import type { Player } from '../audio/types.ts';
import { clamp } from '../core/math.ts';
import type { Store } from '../core/types.ts';
import { sanitizeValues } from '../params/sanitize.ts';
import type { BuiltinPreset } from '../presets/builtins.ts';
import { sanitizePreset } from '../presets/sanitize.ts';
import type { Preset } from '../presets/types.ts';
import type { Backend } from './backend.ts';
import { SETTINGS_SCHEMA, type Settings } from './settings.ts';
import { notifyError, removeToast } from './toasts.ts';
import type { Actions, AppState, Session, UiState } from './types.ts';

export interface ActionsDeps {
  store: Store<AppState>;
  /** Cycled by next/prevPreset, in this order. */
  builtins: readonly BuiltinPreset[];
  fullscreen: { toggle(): void };
  session: Session;
  player: Pick<Player, 'play' | 'pause' | 'seek' | 'paused' | 'mediaTime' | 'duration'>;
  backend: Pick<Backend, 'refresh' | 'deleteTrack'>;
}

/** Overlays Escape closes, the topmost first. */
const OVERLAYS = ['help', 'panel', 'drawer'] as const;

export function createActions({
  store,
  builtins,
  fullscreen,
  session,
  player,
  backend,
}: ActionsDeps): Actions {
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

  function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    const { settings, muted } = store.get();
    const next = sanitizeValues(SETTINGS_SCHEMA, { ...settings, [key]: value });
    // Whichever control sets it (transport, panel, arrows), a non-zero volume leaves mute, even
    // when unchanged: Up at full volume is still the obvious way out.
    if (key === 'volume' && muted && next.volume > 0) store.set({ muted: false });
    // Unchanged settings keep their identity: subscribers of the whole object stay quiet.
    if (Object.is(next[key], settings[key])) return;
    store.set({ settings: next });
  }

  // A track exists to play and seek once the session is ready; before that the demo runs.
  const hasTrack = (): boolean => store.get().status === 'ready';

  function seek(seconds: number): void {
    if (!hasTrack()) return;
    const position = clamp(seconds, 0, player.duration);
    player.seek(position);
    // The ~4 Hz position refresh would leave the seek bar behind the click.
    store.set({ position });
  }

  function dismissError(): void {
    store.set({ status: 'idle', error: null });
  }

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

    setSetting,

    toggleUi: () => flip('hidden'),
    toggleDrawer: () => flip('drawer'),
    togglePanel: () => flip('panel'),
    toggleHelp: () => flip('help'),

    closeOverlay() {
      const { ui, status } = store.get();
      const open = OVERLAYS.find((key) => ui[key]);
      if (open) setUi({ [open]: false });
      else if (status === 'loading') session.cancel();
      else if (status === 'error') dismissError();
    },

    toggleFullscreen: () => fullscreen.toggle(),

    dismissToast(id) {
      store.set((state) => ({ toasts: removeToast(state.toasts, id) }));
    },

    notify: (code) => notifyError(store, code),

    load(source) {
      // Never rejects: failures land in state.error.
      void session.load(source);
    },

    cancelLoad: () => session.cancel(),
    retryLoad: () => session.retry(),
    dismissError,

    togglePlay() {
      if (!hasTrack()) {
        store.set({ playing: !store.get().playing });
      } else if (player.paused) {
        // `playing` follows the player's events (playerSync); only the autoplay verdict is ours.
        void player.play().then((started) => store.set({ autoplayBlocked: !started }));
      } else {
        player.pause();
      }
    },

    seek,
    seekBy: (deltaSeconds) => seek(player.mediaTime() + deltaSeconds),

    setVolume: (volume) => setSetting('volume', volume),
    nudgeVolume: (delta) => setSetting('volume', store.get().settings.volume + delta),
    toggleMute: () => store.set({ muted: !store.get().muted }),

    nudgeAvOffset: (deltaMs) => setSetting('avOffsetMs', store.get().settings.avOffsetMs + deltaMs),

    // Never reject: failures land in state.backend or a toast.
    deleteHistory: (id) => void backend.deleteTrack(id),
    refreshBackend: () => void backend.refresh(),
  };
}
