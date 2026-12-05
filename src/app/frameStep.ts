// THE per-frame step: sample the features at the tick, run the hooks, render. The realtime loop
// and the exporter call the same step, so a frame looks the same live and in a video.
import type { Engine } from '../engine/types.ts';
import type { FeatureSampler, Profile } from '../features/types.ts';
import type { Settings } from './settings.ts';
import type { FrameHook, FrameStep } from './types.ts';

export interface FrameStepDeps {
  engine: Pick<Engine, 'render'>;
  sampler: FeatureSampler;
  settings(): Readonly<Settings>;
  /** The resolved profile the sampler reads (its reactivity scales every modulation). */
  profile(): Profile;
  reducedMotion(): boolean;
}

export function createFrameStep(deps: FrameStepDeps): FrameStep {
  let sampler = deps.sampler;
  // Replaced, never mutated: removing a hook while the hooks run cannot shift the iteration.
  let hooks: readonly FrameHook[] = [];

  return {
    step(tick) {
      const frame = sampler.sample(tick);
      const running = hooks;
      for (let i = 0; i < running.length; i++) (running[i] as FrameHook)(tick, frame);
      deps.engine.render({
        tick,
        frame,
        settings: deps.settings(),
        profile: deps.profile(),
        reducedMotion: deps.reducedMotion(),
      });
    },

    setSampler(next) {
      sampler = next;
    },

    addHook(hook) {
      hooks = [...hooks, hook];
      return () => {
        hooks = hooks.filter((h) => h !== hook);
      };
    },
  };
}
