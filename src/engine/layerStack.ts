// One preset's layers: built, compiled and warmed off-screen, then updated and composited into the
// stack's own render target each frame it is visible.
import { pass } from 'three/tsl';
import type { Node, PassNode, Texture, UniformNode, WebGPURenderer } from 'three/webgpu';
import { HalfFloatType, RenderTarget } from 'three/webgpu';
import { clamp } from '../core/math.ts';
import { createRng, hashSeed } from '../core/rng.ts';
import type { Tick } from '../core/types.ts';
import { FEATURE_IDS, type FeatureId, isTriggerId } from '../features/sources.ts';
import type { BeatClock, FeatureFrame } from '../features/types.ts';
import { createFullscreenLayer, type FullscreenLayer } from '../gpu/tsl/fullscreen.ts';
import { fullSchema } from '../layers/catalog.ts';
import type { COMMON_LAYER_PARAMS } from '../layers/common.params.ts';
import type {
  FrameContext,
  LayerImpl,
  LayerInstance,
  SharedNodes,
  VariantId,
} from '../layers/types.ts';
import { createParamSet } from '../params/paramSet.ts';
import type { ModulationContext, ParamSchema, ParamSet } from '../params/types.ts';
import type { LayerConfig, Preset } from '../presets/types.ts';
import { compositeStack } from './compositor.ts';
import { createParamUniforms, type ParamUniforms } from './paramUniforms.ts';
import type { Backend, QualityProfile } from './types.ts';

/** Per-frame input of every layer in a stack (one object, mutated in place by the engine). */
export interface StackFrame {
  tick: Tick;
  frame: Readonly<FeatureFrame>;
  /** Integrated motion clock, seconds. */
  motion: number;
  /** Motion step: tick.dt while playing (halved under reduced motion), 0 while paused. */
  motionDt: number;
  /** settings.speed */
  speed: number;
  modulation: ModulationContext;
  /** Output size in pixels. */
  width: number;
  height: number;
  reducedMotion: boolean;
}

export interface StackDeps {
  renderer: WebGPURenderer;
  backend: Backend;
  quality: QualityProfile;
  shared: SharedNodes;
  /** The shared palette lookup, offset by a layer's own shift. */
  palette(t: Node<'float'>, layerShift: Node<'float'>): Node<'vec3'>;
  layers(id: VariantId): LayerImpl | undefined;
  /** Output size in pixels at build time (the warm render's size). */
  width: number;
  height: number;
}

export interface LayerStack {
  /** The composite: opaque linear HDR at output resolution. */
  readonly texture: Texture;
  /** Values-only edit: hands each layer (matched by uid) its new param state. */
  setState(preset: Preset): void;
  /** Evaluates params, writes uniforms and runs the layers' update(). Allocation-free. */
  update(frame: StackFrame): void;
  /** Renders the layer passes and composites them into `texture`. */
  render(): void;
  /** Rate phases and stateful layers back to their initial state. */
  reset(): void;
  dispose(): void;
}

/** The FeatureFrame a layer's events() reads, set before each of its update() calls. */
interface FrameSlot {
  frame: Readonly<FeatureFrame> | null;
}

interface StackLayer {
  readonly uid: string;
  readonly instance: LayerInstance;
  readonly params: ParamSet;
  readonly uniforms: ParamUniforms;
  readonly pass: PassNode;
  readonly context: FrameContext;
  readonly slot: FrameSlot;
}

type EventResult = ReturnType<FrameContext['events']>;
type CommonParam = keyof typeof COMMON_LAYER_PARAMS;

/** Last-8-events buffer of a trigger set to 'none' (same sentinel as FeatureFrame.recent). */
const NO_EVENTS = new Float32Array(8).fill(-1e3);
const SILENT = Object.fromEntries(FEATURE_IDS.map((id) => [id, 0])) as Record<FeatureId, number>;
const SILENT_SIGNALS = { values: SILENT, safe: SILENT };
const UNMODULATED: ModulationContext = { reactivity: 0, reducedMotion: false };
const START_TICK: Tick = { time: 0, dt: 0, frame: 0, seeked: true, playing: false };
const START_BEAT: BeatClock = {
  index: 0,
  phase: 0,
  count: 0,
  bar: 0,
  barPhase: 0,
  bpm: 120,
  confidence: 0,
};

/** Layer pass resolution: the variant's base scale × the quality level's, within [0.25, 1]. */
export function passScale(hintScale: number, quality: QualityProfile): number {
  return clamp(hintScale * quality.layerScale, 0.25, 1);
}

/** fullSchema() puts the common params in every layer schema. */
function commonUniform(uniforms: ParamUniforms, key: CommonParam): UniformNode<'float'> {
  const node = uniforms.nodes[key];
  if (!node) throw new Error(`Layer schema without the common param '${key}'`);
  return node;
}

/**
 * Compiles `scene` for `target`. compileAsync snapshots the target synchronously, so it is restored
 * before awaiting: frames rendered meanwhile must not inherit it (PassNode.compileAsync does).
 */
async function compileFor(
  renderer: WebGPURenderer,
  target: RenderTarget,
  { scene, camera }: Pick<LayerInstance, 'scene' | 'camera'>,
): Promise<void> {
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  const compiled = renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(previous);
  await compiled;
}

/** FrameContext.events: a trigger select → this frame's hits (flash-kept when 'lum'). Reused. */
function eventsOf(schema: ParamSchema, params: ParamSet, slot: FrameSlot) {
  const results = new Map<string, EventResult>();
  return (key: string): EventResult => {
    let result = results.get(key);
    if (!result) {
      result = { hit: 0, recent: NO_EVENTS };
      results.set(key, result);
    }
    const def = schema[key];
    const trigger = def?.kind === 'select' ? def.options[params.get(key)]?.value : undefined;
    const { frame } = slot;
    if (
      !frame ||
      def?.kind !== 'select' ||
      !trigger ||
      !isTriggerId(trigger) ||
      trigger === 'none'
    ) {
      result.hit = 0;
      result.recent = NO_EVENTS;
      return result;
    }
    const safe = def.safety === 'lum';
    result.hit = (safe ? frame.safeHits : frame.hits)[trigger];
    result.recent = (safe ? frame.recentSafe : frame.recent)[trigger];
    return result;
  };
}

async function createLayer(
  config: LayerConfig,
  impl: LayerImpl,
  preset: Preset,
  deps: StackDeps,
): Promise<StackLayer> {
  const schema = fullSchema(impl.meta);
  const params = createParamSet(schema);
  params.setState(config.state);
  // Base values, so the compile and the warm render already see the layer's look.
  params.evaluate(SILENT_SIGNALS, 0, 0, UNMODULATED);
  const uniforms = createParamUniforms(schema);
  uniforms.write(params);
  const shift = commonUniform(uniforms, 'paletteShift');
  const instance = await impl.create(
    {
      renderer: deps.renderer,
      backend: deps.backend,
      quality: deps.quality,
      rng: createRng(hashSeed(preset.seed, config.uid)),
      shared: deps.shared,
      palette: (t) => deps.palette(t, shift),
      u: uniforms.nodes,
    },
    config.state.values,
  );
  const hints = impl.meta.render;
  const layerPass = pass(instance.scene, instance.camera, {
    samples: hints.msaa ? deps.quality.msaa : 0,
    depthBuffer: hints.depth,
  }).setResolutionScale(passScale(hints.scale, deps.quality));
  const slot: FrameSlot = { frame: null };
  const context: FrameContext = {
    tick: START_TICK,
    motion: 0,
    beat: START_BEAT,
    params,
    width: deps.width,
    height: deps.height,
    reducedMotion: false,
    events: eventsOf(schema, params, slot),
  };
  return { uid: config.uid, instance, params, uniforms, pass: layerPass, context, slot };
}

function disposeLayer(layer: StackLayer): void {
  layer.instance.dispose();
  layer.pass.dispose();
}

/** Layers then their composite; everything built so far is disposed if a layer fails. */
async function assemble(
  preset: Preset,
  deps: StackDeps,
): Promise<{ layers: StackLayer[]; composite: FullscreenLayer }> {
  const layers: StackLayer[] = [];
  try {
    for (const config of preset.layers) {
      const impl = config.enabled ? deps.layers(config.variant) : undefined;
      if (impl) layers.push(await createLayer(config, impl, preset, deps));
    }
  } catch (error) {
    for (const layer of layers) disposeLayer(layer);
    throw error;
  }
  const composite = createFullscreenLayer(
    compositeStack(
      layers.map((layer) => ({
        texture: layer.pass.getTextureNode(),
        scale: layer.pass.getResolutionScale(),
        opacity: commonUniform(layer.uniforms, 'opacity'),
        blend: commonUniform(layer.uniforms, 'blend'),
      })),
      deps.shared.paletteBg,
    ),
  );
  return { layers, composite };
}

/**
 * Builds the enabled layers of `preset` (unknown variants are skipped), compiles every pipeline
 * against its real target and renders the stack once off-screen, so revealing it never stalls.
 */
export async function buildStack(preset: Preset, deps: StackDeps): Promise<LayerStack> {
  const { renderer } = deps;
  const { layers, composite } = await assemble(preset, deps);
  const target = new RenderTarget(deps.width, deps.height, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  let width = 0;
  let height = 0;

  function dispose(): void {
    for (const layer of layers) disposeLayer(layer);
    composite.dispose();
    target.dispose();
  }

  function resize(nextWidth: number, nextHeight: number): void {
    width = nextWidth;
    height = nextHeight;
    target.setSize(width, height);
    for (const layer of layers) layer.instance.resize?.(width, height);
  }

  const stack: LayerStack = {
    texture: target.texture,
    setState(next) {
      const states = new Map(next.layers.map((config) => [config.uid, config.state]));
      for (const layer of layers) {
        const state = states.get(layer.uid);
        if (state) layer.params.setState(state);
      }
    },
    update(input) {
      if (input.width !== width || input.height !== height) resize(input.width, input.height);
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i] as StackLayer;
        layer.params.evaluate(input.frame, input.motionDt, input.speed, input.modulation);
        layer.uniforms.write(layer.params);
        if (!layer.instance.update) continue;
        const { context } = layer;
        layer.slot.frame = input.frame;
        context.tick = input.tick;
        context.motion = input.motion;
        context.beat = input.frame.beat;
        context.width = input.width;
        context.height = input.height;
        context.reducedMotion = input.reducedMotion;
        layer.instance.update(context);
      }
    },
    render() {
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(composite.scene, composite.camera);
      renderer.setRenderTarget(previous);
    },
    reset() {
      for (const layer of layers) {
        layer.params.reset();
        layer.instance.reset?.();
      }
    },
    dispose,
  };

  try {
    for (const layer of layers) await compileFor(renderer, layer.pass.renderTarget, layer.instance);
    await compileFor(renderer, target, composite);
    resize(deps.width, deps.height);
    // Warm render: in spike A a fresh stack dropped one frame when first shown without it.
    stack.render();
  } catch (error) {
    dispose();
    throw error;
  }
  return stack;
}
