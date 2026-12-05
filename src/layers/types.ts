// Layer contract. Only `import type` from three here: the pure catalog depends on this file.
import type {
  Camera,
  Node,
  Scene,
  TextureNode,
  UniformArrayNode,
  UniformNode,
  WebGPURenderer,
} from 'three/webgpu';
import type { Rng, Tick } from '../core/types.ts';
import type { Backend, QualityProfile } from '../engine/types.ts';
import type { BeatClock } from '../features/types.ts';
import type { ParamSchema, ParamValue } from '../params/types.ts';

export const LAYER_TYPES = ['background', 'spectrum', 'particles', 'terrain', 'abstract'] as const;
export type LayerType = (typeof LAYER_TYPES)[number];
export type VariantId = `${LayerType}.${string}`;

export const BLEND_MODES = ['normal', 'add', 'screen', 'multiply', 'lighten'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export interface LayerRenderHints {
  /** Base resolution scale of the layer pass (× quality.layerScale). */
  scale: number;
  msaa: boolean;
  depth: boolean;
  /** Relative GPU cost, for budgeting. */
  cost: 1 | 2 | 3;
  defaultBlend: BlendMode;
  /** Holds simulation state (needs reset() and an export pre-roll). */
  stateful: boolean;
}

/** Pure description of a variant (lives in <variant>.params.ts, no three). */
export interface LayerMeta {
  id: VariantId;
  type: LayerType;
  label: string;
  description: string;
  params: ParamSchema;
  render: LayerRenderHints;
}

/**
 * The ONLY shared GPU inputs a layer may read (written by the engine once per frame). Typed TSL
 * nodes: an untyped `Node` exposes no operators in @types/three r187.
 */
export interface SharedNodes {
  /** BAND_COUNT levels packed 4 per vec4: read through gpu/tsl/audio.ts spectrumAt. */
  spectrum: UniformArrayNode<'vec4'>;
  /** WAVE_SIZE samples packed 4 per vec4: read through gpu/tsl/audio.ts waveAt. */
  waveform: UniformArrayNode<'vec4'>;
  /** Whole-track spectrum history, read through gpu/tsl/audio.ts historyAt(shared, t, band). */
  history: TextureNode;
  /** Heard track time, seconds. */
  time: Node<'float'>;
  /** Integrated motion clock, seconds (speed-scaled, frozen while paused). */
  motion: Node<'float'>;
  beatCount: Node<'float'>;
  beatPhase: Node<'float'>;
  /** settings.intensity (0..2). */
  glow: Node<'float'>;
  frameSeed: Node<'uint'>;
  /** Output size in pixels. */
  resolution: Node<'vec2'>;
  /** Linear RGB. */
  paletteBg: Node<'vec3'>;
  /** Linear RGB. */
  paletteAccent: Node<'vec3'>;
}

export interface LayerContext {
  /**
   * For compute only: create() must await renderer.compileComputeAsync(...) on its compute nodes,
   * so the first dispatch during a crossfade never compiles synchronously (spike A).
   */
  renderer: WebGPURenderer;
  backend: Backend;
  quality: QualityProfile;
  /** Seeded with hashSeed(preset.seed, layer.uid). */
  rng: Rng;
  shared: SharedNodes;
  /** Shared palette (linear RGB) at gradient position t, already offset by this layer's paletteShift. */
  palette(t: Node<'float'>): Node<'vec3'>;
  /**
   * One float uniform per non-rebuild param of the layer (already modulated by the engine):
   * number → value, rate → integrated phase, select → option index, toggle → 0/1.
   */
  u: Readonly<Record<string, UniformNode<'float'>>>;
}

/** What update() sees: no raw feature frame (layers react through params, arrays and events). */
export interface FrameContext {
  tick: Tick;
  /** Integrated motion clock (speed-scaled, frozen while paused). */
  motion: number;
  beat: Readonly<BeatClock>;
  params: { get(key: string): number };
  width: number;
  height: number;
  reducedMotion: boolean;
  /** Resolves the layer's trigger select param (and its lum safety) to events. */
  events(triggerParam: string): { hit: number; recent: Float32Array };
}

export interface LayerInstance {
  readonly scene: Scene;
  readonly camera: Camera;
  update?(ctx: FrameContext): void;
  resize?(width: number, height: number): void;
  reset?(): void;
  dispose(): void;
}

export interface LayerImpl {
  meta: LayerMeta;
  create(
    ctx: LayerContext,
    initial: Readonly<Record<string, ParamValue>>,
  ): LayerInstance | Promise<LayerInstance>;
}
