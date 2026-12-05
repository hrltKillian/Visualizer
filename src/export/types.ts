// Offline video export contract (one exporter: frame by frame, mediabunny + WebCodecs).
import type { AppError } from '../../shared/errors.ts';
import type { FrameStep } from '../app/types.ts';
import type { Engine, QualityLevel } from '../engine/types.ts';
import type { FeatureSampler } from '../features/types.ts';
import type { Preset } from '../presets/types.ts';

export const ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type AspectId = (typeof ASPECTS)[number];

export const SHORT_SIDES = [720, 1080, 1440, 2160] as const;
export type ShortSide = (typeof SHORT_SIDES)[number];

export interface ExportOptions {
  aspect: AspectId;
  shortSide: ShortSide;
  fps: 30 | 60;
  quality: QualityLevel;
  /** seconds */
  start: number;
  /** seconds */
  end: number;
}

export interface ExportPlan {
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  container: 'mp4' | 'webm';
  video: 'avc' | 'vp9' | 'av1' | 'vp8';
  audio: 'aac' | 'opus';
  videoBitrate: number;
  audioBitrate: number;
  preRollS: number;
  estimatedBytes: number;
}

export interface ExportDeps {
  engine: Engine;
  frameStep: FrameStep;
  makeSampler(): FeatureSampler;
  bytes: ArrayBuffer;
  preset: Preset;
}

export interface ExportProgress {
  frame: number;
  frameCount: number;
  renderFps: number;
  etaS: number;
}

export interface Exporter {
  plan(options: ExportOptions): Promise<ExportPlan | AppError>;
  run(
    plan: ExportPlan,
    deps: ExportDeps,
    sink: FileSystemWritableFileStream | null,
    signal: AbortSignal,
    onProgress: (progress: ExportProgress) => void,
  ): Promise<Blob | null>;
}
