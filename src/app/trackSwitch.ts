// Which features drive the visuals: the analysed track while one is active, else the demo. One
// activation swaps the timeline, the sampler, the bindings' track and the heard-time source.
import type { MediaClock } from '../audio/types.ts';
import type { HeardTime } from '../core/types.ts';
import type { Engine } from '../engine/types.ts';
import { resolveProfile } from '../features/profiles.ts';
import { createSampler, type FeatureTrack } from '../features/sampler.ts';
import type { FeatureSampler, ProfileId } from '../features/types.ts';
import type { Bindings, TrackBinding } from './bindings.ts';
import type { Settings } from './settings.ts';
import type { FrameStep } from './types.ts';

export interface TrackSwitchDeps {
  engine: Pick<Engine, 'setTimeline'>;
  frameStep: Pick<FrameStep, 'setSampler'>;
  bindings: Pick<Bindings, 'setTrack'>;
  settings(): Readonly<Settings>;
  demo: { track: FeatureTrack; heard(nowMs: number): HeardTime };
  media: MediaClock;
}

export interface TrackSwitch {
  /** A real track (session activation), or null for the demo (unload, cancel, error). */
  activate(track: FeatureTrack | null): void;
  /** The loop's heard time: the media clock while a real track is active, else the demo clock. */
  heard(nowMs: number): HeardTime;
  /** The sampler of the active track. */
  readonly sampler: FeatureSampler;
}

/** A track ready to drive the visuals: its own sampler, its timeline and resolved profile. */
export interface BoundTrack extends TrackBinding {
  sampler: FeatureSampler;
}

/**
 * A fresh sampler on `track` with the profile resolved against its timeline. Also builds the
 * initial track that createFrameStep and createBindings need before the switch exists.
 */
export function bindTrack(track: FeatureTrack, profileId: ProfileId): BoundTrack {
  const profile = resolveProfile(profileId, track.timeline);
  return { sampler: createSampler(track, profile), timeline: track.timeline, profile };
}

/** Starts on the demo: activated at creation, as the bindings push the first look. */
export function createTrackSwitch(deps: TrackSwitchDeps): TrackSwitch {
  let real = false;
  let sampler: FeatureSampler;

  function activate(track: FeatureTrack | null): void {
    const next = track ?? deps.demo.track;
    const binding = bindTrack(next, deps.settings().profile);
    real = track !== null;
    sampler = binding.sampler;
    deps.engine.setTimeline(next.timeline);
    deps.frameStep.setSampler(binding.sampler);
    deps.bindings.setTrack(binding);
  }

  activate(null);

  return {
    activate,
    heard: (nowMs) => (real ? deps.media.heard(nowMs) : deps.demo.heard(nowMs)),
    get sampler() {
      return sampler;
    },
  };
}
