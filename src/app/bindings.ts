// Store → side effects: the engine, the sampler and the UI accent follow the state, once at
// creation and then on every change of their slice. UI code never calls the engine itself.
import type { FeatureTimeline } from '../analysis/types.ts';
import { resolvePalette } from '../color/resolve.ts';
import type { Store, Unsubscribe } from '../core/types.ts';
import type { Engine } from '../engine/types.ts';
import { resolveProfile } from '../features/profiles.ts';
import type { FeatureSampler, Profile } from '../features/types.ts';
import type { Preset } from '../presets/types.ts';
import type { AppState } from './types.ts';

/** The playing track as the bindings see it. */
export interface TrackBinding {
  sampler: Pick<FeatureSampler, 'setProfile'>;
  timeline: FeatureTimeline;
  /** The profile the sampler was created with: resolveProfile(settings.profile, timeline). */
  profile: Profile;
}

export interface BindingsDeps {
  store: Store<AppState>;
  engine: Pick<Engine, 'apply' | 'setPalette' | 'setQuality'>;
  track: TrackBinding;
  /** Receives the --accent custom property (document.documentElement). */
  accentTarget: { style: Pick<CSSStyleDeclaration, 'setProperty'> };
}

export interface Bindings {
  /** The resolved profile the sampler reads; frameStep hands it to the engine. */
  profile(): Profile;
  /** Phase 2 track swap: later profile changes re-resolve against this timeline and sampler. */
  setTrack(track: TrackBinding): void;
  dispose(): void;
}

/** Edits crossfade faster than preset switches (the engine's default, 600 ms). */
export const EDIT_CROSSFADE_S = 0.2;

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** A superseded build is expected (latest wins); anything else is a real failure. */
function report(error: unknown): void {
  if (!isAbort(error)) console.error(error);
}

export function createBindings({ store, engine, track, accentTarget }: BindingsDeps): Bindings {
  let current = track;
  let profile = track.profile;
  let shownColors = '';

  function applyPreset(preset: Preset, crossfadeS?: number): void {
    engine.apply(preset, crossfadeS).catch(report);
  }

  function syncPalette(fadeS?: number): void {
    const { preset, coverPalette } = store.get();
    const palette = resolvePalette(preset.palette, coverPalette);
    // Every edit makes a new palette object: only new colours restart the fade.
    const colors = [...palette.stops, palette.background, palette.accent].join(' ');
    if (colors === shownColors) return;
    shownColors = colors;
    engine.setPalette(palette, fadeS);
    accentTarget.style.setProperty('--accent', palette.accent);
  }

  // The first look and palette cut in: there is nothing to crossfade from yet.
  applyPreset(store.get().preset, 0);
  syncPalette(0);

  const unsubscribes: Unsubscribe[] = [
    store.select(
      (state) => state.preset,
      (preset) => applyPreset(preset, store.get().dirty ? EDIT_CROSSFADE_S : undefined),
    ),
    store.select(
      (state) => state.preset.palette,
      () => syncPalette(),
    ),
    store.select(
      (state) => state.coverPalette,
      () => syncPalette(),
    ),
    store.select(
      (state) => state.settings.quality,
      (level) => {
        engine.setQuality(level).catch(report);
      },
    ),
    store.select(
      (state) => state.settings.profile,
      (id) => {
        profile = resolveProfile(id, current.timeline);
        current.sampler.setProfile(profile);
      },
    ),
  ];

  return {
    profile: () => profile,
    setTrack(next) {
      current = next;
      profile = next.profile;
    },
    dispose() {
      for (const unsubscribe of unsubscribes) unsubscribe();
    },
  };
}
