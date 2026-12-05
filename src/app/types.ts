// Application contracts: state, the only mutators (Actions), and the per-frame step.
import type { TrackMeta } from '../../shared/api.ts';
import type { AppError } from '../../shared/errors.ts';
import type { VideoId } from '../../shared/youtube.ts';
import type { LoadStep, TrackInfo, TrackSource } from '../audio/types.ts';
import type { ResolvedPalette } from '../color/types.ts';
import type { Tick } from '../core/types.ts';
import type { ExportOptions } from '../export/types.ts';
import type { FeatureFrame, FeatureSampler } from '../features/types.ts';
import type { Preset } from '../presets/types.ts';
import type { Settings } from './settings.ts';

export const STATUSES = ['idle', 'loading', 'ready', 'error'] as const;
export type Status = (typeof STATUSES)[number];

export interface UiState {
  drawer: boolean;
  panel: boolean;
  help: boolean;
  /** Auto-hidden chrome (idle pointer while playing) or H. */
  hidden: boolean;
}

export interface AppState {
  status: Status;
  load: { step: LoadStep | null; progress: number };
  error: AppError | null;
  track: TrackInfo | null;
  playing: boolean;
  /** Playback position in seconds, refreshed ~4 Hz for the UI (frames read the clock directly). */
  position: number;
  /** The working copy of the look. */
  preset: Preset;
  /** Library id the working preset came from ('builtin:<slug>' or a user id), null if new. */
  presetOriginId: string | null;
  dirty: boolean;
  settings: Settings;
  /** Runtime only, never saved in presets. */
  coverPalette: ResolvedPalette | null;
  queue: TrackSource[];
  history: TrackMeta[];
  /** While true, loop.start() refuses to run (the exporter drives frames). */
  exporting: boolean;
  ui: UiState;
}

/** The ONLY way UI modules change anything. */
export interface Actions {
  load(source: TrackSource): void;
  cancelLoad(): void;
  togglePlay(): void;
  seek(seconds: number): void;
  seekBy(deltaSeconds: number): void;
  setVolume(volume: number): void;
  nudgeVolume(delta: number): void;
  toggleMute(): void;
  nudgeAvOffset(deltaMs: number): void;
  applyPreset(idOrPreset: string | Preset): void;
  nextPreset(): void;
  prevPreset(): void;
  editPreset(edit: (preset: Preset) => Preset): void;
  savePreset(): void;
  savePresetAs(name: string): void;
  renamePreset(id: string, name: string): void;
  deletePreset(id: string): void;
  toggleFavourite(id: string): void;
  applyFavourite(slot: number): void;
  importFile(file: File): void;
  exportPresets(ids: readonly string[] | 'all'): void;
  copyShareLink(): void;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  nextPalette(): void;
  savePalette(name: string): void;
  enqueue(source: TrackSource): void;
  playNext(): void;
  dequeue(index: number): void;
  moveInQueue(from: number, to: number): void;
  deleteHistory(id: VideoId): void;
  toggleFullscreen(): void;
  toggleUi(): void;
  toggleDrawer(): void;
  togglePanel(): void;
  toggleHelp(): void;
  closeOverlay(): void;
  startExport(options: ExportOptions): void;
  cancelExport(): void;
}

/** Runs inside frameStep after sampling and before rendering. The Director lands here (Phase 9). */
export type FrameHook = (tick: Tick, frame: Readonly<FeatureFrame>) => void;

/** THE per-frame step, shared by the realtime loop and the exporter. */
export interface FrameStep {
  step(tick: Tick): void;
  setSampler(sampler: FeatureSampler): void;
  addHook(hook: FrameHook): () => void;
}
