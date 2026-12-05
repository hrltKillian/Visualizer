// The fixed post chain, built once per renderer:
// trails → + bloom → chromatic aberration → grade → renderOutput (AgX + sRGB) → vignette → grain.
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { renderOutput, saturation, uniform, vec2, vec4 } from 'three/tsl';
import type { Node, WebGPURenderer } from 'three/webgpu';
import { RenderPipeline } from 'three/webgpu';
import { createTrail, grainDither, trailDamp, vignette } from '../gpu/tsl/post.ts';
import { createParamSet } from '../params/paramSet.ts';
import type { ModulationContext, ModulationSignals, ParamState } from '../params/types.ts';
import { POST_SCHEMA } from './post.params.ts';

/** Exposure lift per unit of the palette's flash param. */
export const FLASH_GAIN = 0.35;
/** Global photosensitivity caps (plan §7.3): flash ≤ 0.6, total lift ≤ +0.5 stop. */
export const MAX_FLASH = 0.6;
export const MAX_EXPOSURE_LIFT = Math.SQRT2;

/**
 * Final exposure multiplier: the modulated exposure lifted by the flash, never more than +0.5 stop
 * above the preset's base exposure (modulation and flash together).
 */
export function gradeExposure(base: number, modulated: number, flash: number): number {
  const lifted = modulated * (1 + FLASH_GAIN * Math.min(Math.max(flash, 0), MAX_FLASH));
  return Math.min(lifted, base * MAX_EXPOSURE_LIFT);
}

export interface PostFrame {
  /** Clock step, seconds (trails decay with it, also while paused). */
  dt: number;
  /** settings.intensity: multiplies the bloom. */
  intensity: number;
  reducedMotion: boolean;
  /** The palette's evaluated flash param. */
  flash: number;
  /** Output size in pixels. */
  width: number;
  height: number;
}

export interface PostChain {
  /** The preset's post state (POST_SCHEMA). */
  setState(state: ParamState): void;
  evaluate(signals: ModulationSignals, dt: number, speed: number, ctx: ModulationContext): void;
  /** Renders `input` through the chain to the canvas. */
  render(frame: PostFrame): void;
  clearTrails(): void;
  dispose(): void;
}

type PostKey = keyof typeof POST_SCHEMA;

/** `input`: the crossfade (linear HDR). `frameSeed`: the shared per-frame grain seed. */
export function createPostChain(
  renderer: WebGPURenderer,
  input: Node<'vec4'>,
  frameSeed: Node<'uint'>,
): PostChain {
  const params = createParamSet(POST_SCHEMA);
  const get = (key: PostKey) => params.get(key);
  let baseExposure: number = POST_SCHEMA.exposure.default;

  const trail = createTrail(input);
  const glow = bloom(
    trail.output,
    0,
    POST_SCHEMA.bloomRadius.default,
    POST_SCHEMA.bloomThreshold.default,
  );
  const fringe = uniform(0);
  const exposure = uniform(1);
  const saturationAmount = uniform(1);
  const vignetteAmount = uniform(0);
  const grainAmount = uniform(0);
  // The add/RTT node is a vec4 at run time; the addon's typings return a plain Node.
  const fringed = chromaticAberration(
    trail.output.add(glow),
    fringe,
    vec2(0.5, 0.5),
  ) as unknown as Node<'vec4'>;
  const graded = vec4(saturation(fringed.rgb.mul(exposure), saturationAmount), 1);
  const pipeline = new RenderPipeline(renderer);
  // renderOutput() below applies AgX + sRGB once, before the display-referred finish.
  pipeline.outputColorTransform = false;
  pipeline.outputNode = grainDither(
    vignette(renderOutput(graded), vignetteAmount),
    grainAmount,
    frameSeed,
  );

  return {
    setState(state) {
      params.setState(state);
      const value = state.values.exposure;
      baseExposure = typeof value === 'number' ? value : POST_SCHEMA.exposure.default;
    },
    evaluate(signals, dt, speed, ctx) {
      params.evaluate(signals, dt, speed, ctx);
    },
    render(frame) {
      glow.strength.value = get('bloomStrength') * frame.intensity;
      glow.radius.value = get('bloomRadius');
      glow.threshold.value = get('bloomThreshold');
      fringe.value = frame.reducedMotion ? 0 : get('chromatic');
      exposure.value = gradeExposure(baseExposure, get('exposure'), frame.flash);
      saturationAmount.value = get('saturation');
      vignetteAmount.value = get('vignette');
      grainAmount.value = get('grain');
      trail.render(renderer, frame.width, frame.height, trailDamp(frame.dt, get('trails')));
      pipeline.render();
    },
    clearTrails() {
      trail.clear();
    },
    dispose() {
      trail.dispose();
      glow.dispose();
      pipeline.dispose();
    },
  };
}
