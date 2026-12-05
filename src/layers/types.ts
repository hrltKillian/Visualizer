// Layer contract. Only `import type` from three here: the pure catalog depends on this file.
import type { Camera, Node, Scene, UniformNode, WebGPURenderer } from 'three/webgpu';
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

/** The ONLY shared GPU inputs a layer may read (written by the engine once per frame). */
export interface SharedNodes {
  spectrum: Node;
  waveform: Node;
  /** Whole-track spectrum history, read through gpu/tsl/sample.ts historyAt(t, band). */
  history: Node;
  time: Node;
  motion: Node;
  beatCount: Node;
  beatPhase: Node;
  glow: Node;
  frameSeed: Node;
  resolution: Node;
  paletteBg: Node;
  paletteAccent: Node;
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
  /** Shared palette already offset by this layer's paletteShift. */
  palette(t: Node): Node;
  /** One uniform per non-rebuild param of the layer (already modulated by the engine). */
  u: Readonly<Record<string, UniformNode<number>>>;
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
