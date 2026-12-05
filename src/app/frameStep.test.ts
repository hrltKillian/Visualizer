import { describe, expect, it, vi } from 'vitest';
import type { Tick } from '../core/types.ts';
import type { RenderInput } from '../engine/types.ts';
import { PROFILES } from '../features/profiles.ts';
import type { FeatureFrame, FeatureSampler } from '../features/types.ts';
import { defaultValues } from '../params/schema.ts';
import { createFrameStep } from './frameStep.ts';
import { SETTINGS_SCHEMA } from './settings.ts';

const tick = (frame: number): Tick => ({
  time: frame / 60,
  dt: 1 / 60,
  frame,
  seeked: false,
  playing: true,
});

function fakeSampler(name: string): FeatureSampler & { frames: Tick[] } {
  const frames: Tick[] = [];
  const frame = { time: 0, name } as unknown as FeatureFrame;
  return {
    frames,
    sample(t) {
      frames.push(t);
      return frame;
    },
    setProfile: vi.fn(),
  };
}

function setup() {
  const log: string[] = [];
  const rendered: RenderInput[] = [];
  const engine = {
    render: vi.fn((input: RenderInput) => {
      log.push('render');
      rendered.push(input);
    }),
  };
  const sampler = fakeSampler('first');
  const settings = defaultValues(SETTINGS_SCHEMA);
  let reducedMotion = false;
  const step = createFrameStep({
    engine,
    sampler,
    settings: () => settings,
    profile: () => PROFILES.calm,
    reducedMotion: () => reducedMotion,
  });
  return {
    step,
    sampler,
    settings,
    log,
    rendered,
    setReducedMotion: (on: boolean) => {
      reducedMotion = on;
    },
  };
}

describe('createFrameStep', () => {
  it('samples at the tick, then renders that frame with the current inputs', () => {
    const { step, sampler, settings, rendered, setReducedMotion } = setup();
    const t = tick(3);
    setReducedMotion(true);
    step.step(t);
    expect(sampler.frames).toEqual([t]);
    expect(rendered).toHaveLength(1);
    const input = rendered[0] as RenderInput;
    expect(input.tick).toBe(t);
    expect(input.frame).toMatchObject({ name: 'first' });
    expect(input.settings).toBe(settings);
    expect(input.profile).toBe(PROFILES.calm);
    expect(input.reducedMotion).toBe(true);
  });

  it('runs hooks in order between sampling and rendering, until removed', () => {
    const { step, log } = setup();
    const removeA = step.addHook((t, frame) => {
      log.push(`a:${t.frame}:${(frame as unknown as { name: string }).name}`);
    });
    step.addHook(() => {
      log.push('b');
    });
    step.step(tick(0));
    removeA();
    removeA();
    step.step(tick(1));
    expect(log).toEqual(['a:0:first', 'b', 'render', 'b', 'render']);
  });

  it('lets a hook remove itself without skipping the next one', () => {
    const { step, log } = setup();
    const remove = step.addHook(() => {
      log.push('once');
      remove();
    });
    step.addHook(() => {
      log.push('always');
    });
    step.step(tick(0));
    step.step(tick(1));
    expect(log).toEqual(['once', 'always', 'render', 'always', 'render']);
  });

  it('samples the swapped sampler from the next step on', () => {
    const { step, sampler, rendered } = setup();
    const next = fakeSampler('second');
    step.step(tick(0));
    step.setSampler(next);
    step.step(tick(1));
    expect(sampler.frames).toHaveLength(1);
    expect(next.frames).toHaveLength(1);
    expect(rendered[1]?.frame).toMatchObject({ name: 'second' });
  });
});
