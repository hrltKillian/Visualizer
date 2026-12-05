// Engine contract (pure types: no three import, so pure modules may depend on it).
import type { FeatureTimeline } from '../analysis/types.ts';
import type { Settings } from '../app/settings.ts';
import type { ResolvedPalette } from '../color/types.ts';
import type { Tick } from '../core/types.ts';
import type { FeatureFrame, Profile } from '../features/types.ts';
import type { LayerImpl, VariantId } from '../layers/types.ts';
import type { Preset } from '../presets/types.ts';

export const QUALITY_LEVELS = ['max', 'high', 'medium', 'low'] as const;
export type QualityLevel = (typeof QUALITY_LEVELS)[number];

export interface QualityProfile {
  level: QualityLevel;
  dprCap: number;
  maxPixels: number;
  layerScale: number;
  msaa: 0 | 2 | 4;
  /** Fraction of the per-variant particle budget. */
  particles: number;
  raySteps: number;
  meshDetail: number;
}

export type Backend = 'webgpu' | 'webgl2';

export interface RenderInput {
  tick: Tick;
  frame: Readonly<FeatureFrame>;
  settings: Readonly<Settings>;
  profile: Profile;
  /** Resolved from settings.reducedMotion ('system' reads prefers-reduced-motion). */
  reducedMotion: boolean;
}

/** Opaque handle to a prepared (built, compiled, warmed) layer stack. */
export interface StackHandle {
  readonly id: number;
}

export interface TransitionTiming {
  /** Clock time (accumulated Tick.dt) at which the crossfade starts. */
  startTime: number;
  /** seconds; 0 = instant cut */
  duration: number;
}

export interface DebugStats {
  fps: number;
  cpuMs: number;
  gpuMs: number | null;
  backend: Backend;
  pixels: number;
  drawCalls: number;
}

export interface Engine {
  readonly backend: Backend;
  /** A getter: the canvas is recreated on device loss. */
  readonly canvas: HTMLCanvasElement;
  /** Build + compileAsync + warm a stack without displaying it. Latest-wins: supersedes pending ones. */
  prepare(preset: Preset): Promise<StackHandle>;
  /** Crossfade to a prepared stack; the mix is computed inside render() from Tick time. */
  transition(handle: StackHandle, timing: TransitionTiming): void;
  /** classifyChange: 'values' → ParamSet.setState only; 'structure' → prepare + transition(now). */
  apply(preset: Preset, crossfadeS?: number): Promise<void>;
  setPalette(palette: ResolvedPalette, fadeS?: number): void;
  setTimeline(timeline: FeatureTimeline | null): void;
  setQuality(level: QualityLevel): Promise<void>;
  /** Export: fixed render size, pixelRatio 1, ResizeObserver suspended. Returns unlock. */
  lockSize(width: number, height: number): () => void;
  /** Motion/rate integrators, palette drift, trails and stateful layers back to their initial state. */
  reset(): void;
  render(input: RenderInput): void;
  stats(): DebugStats;
  dispose(): void;
}

export interface EngineOptions {
  /** #stage: the engine owns the canvas inside it (and recreates it on device loss). */
  host: HTMLElement;
  /** Registry lookup, injected by main.ts so the engine never imports the layer implementations. */
  layers: (id: VariantId) => LayerImpl | undefined;
  quality: QualityLevel;
  forceWebGL?: boolean;
  /** Called after a device loss has been recovered (the UI shows a DEVICE_LOST toast). */
  onDeviceLost?: () => void;
}
