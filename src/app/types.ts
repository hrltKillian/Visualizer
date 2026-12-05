// Application contracts: state, the only mutators (Actions), and the per-frame step.
import type { HealthResponse, TrackMeta } from '../../shared/api.ts';
import type { AppError, ErrorCode } from '../../shared/errors.ts';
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

/** The running load (status 'loading'): the loading screen shows the steps of `kind`. */
export interface LoadState {
  /**
   * Numbers the loads (0 = none): a newer load restarts the loading card's timers even though the
   * status stays 'loading'.
   */
  id: number;
  kind: TrackSource['kind'] | null;
  step: LoadStep | null;
  /** 0..1 progress of the current step; 0 when unknown. */
  progress: number;
}

/** No load running (status other than 'loading'). */
export const NO_LOAD: LoadState = { id: 0, kind: null, step: null, progress: 0 };

/** Points of TrackAnalysis.overview (the seek bar's energy curve). */
export const OVERVIEW_POINTS = 512;

/** What the UI shows about the analysed track. The timeline itself never enters the store. */
export interface TrackAnalysis {
  bpm: number;
  /** 0..1 */
  beatConfidence: number;
  /** OVERVIEW_POINTS values 0..1: the energy curve, max-downsampled, drawn by the seek bar. */
  overview: Float32Array;
  /** Wall-clock milliseconds spent decoding, then analysing (debug panel, benchmark). */
  decodeMs: number;
  analysisMs: number;
}

/**
 * The local yt-dlp API as last seen (GET /api/health). 'down' = YouTube links cannot load, and
 * `code` says why: BACKEND_DOWN when no API answered (`pnpm build` output served elsewhere, the dev
 * server stopped), else the error the API answered with. Files keep working either way.
 */
export type BackendState =
  | { status: 'unknown' }
  | { status: 'down'; code: ErrorCode }
  | { status: 'up'; health: HealthResponse };

/** A transient notice (storage full, device lost, unsupported drop...). */
export interface Toast {
  id: number;
  title: string;
  message?: string;
}

export interface AppState {
  status: Status;
  load: LoadState;
  error: AppError | null;
  /** The track being loaded or played (a file's title is known before decoding). */
  track: TrackInfo | null;
  /** Set when the analysis finishes (status 'ready'), null otherwise. */
  analysis: TrackAnalysis | null;
  /** True while the visuals' clock runs: mirrors the player with a track, Space-toggled on the demo. */
  playing: boolean;
  /** The autoplay policy refused play(): the "Click to start" overlay is up. */
  autoplayBlocked: boolean;
  /** Runtime only (the volume itself is a setting). */
  muted: boolean;
  /** Heard position in seconds, refreshed ~4 Hz for the UI (frames read the clock directly). */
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
  /** Cached YouTube tracks, most recently played first (GET /api/tracks): the landing's Recent row. */
  history: TrackMeta[];
  backend: BackendState;
  /** While true, loop.start() refuses to run (the exporter drives frames). */
  exporting: boolean;
  ui: UiState;
  /** Oldest first; each view entry auto-dismisses. */
  toasts: readonly Toast[];
}

// The ONLY way UI modules change anything. Grouped by the phase that delivers them: each phase
// adds its group to the `Actions` alias below (additive, no existing group changes).

/** Phase 1 */
export interface PresetActions {
  applyPreset(idOrPreset: string | Preset): void;
  nextPreset(): void;
  prevPreset(): void;
  editPreset(edit: (preset: Preset) => Preset): void;
}

/** Phase 1 */
export interface SettingsActions {
  /** Sanitized against SETTINGS_SCHEMA. A non-zero volume also leaves mute. */
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
}

/** Phase 1 (dismissToast with Phase 2's toasts) */
export interface ViewActions {
  toggleUi(): void;
  toggleDrawer(): void;
  togglePanel(): void;
  toggleHelp(): void;
  /**
   * Escape: closes the topmost overlay (help, panel, drawer); with none open, cancels a running
   * load, else dismisses the error card.
   */
  closeOverlay(): void;
  toggleFullscreen(): void;
  dismissToast(id: number): void;
  /** Raises the toast for `code` (a pasted link that cannot load). */
  notify(code: ErrorCode): void;
}

/** Phase 2 (YouTube sources in Phase 3) */
export interface PlaybackActions {
  load(source: TrackSource): void;
  cancelLoad(): void;
  /** The error card's Retry: loads the last source again. */
  retryLoad(): void;
  /** The error card's Back: returns to the landing screen. */
  dismissError(): void;
  /** With a track: play/pause the player (from a gesture, this also clears autoplayBlocked). Without: freezes/resumes the demo. */
  togglePlay(): void;
  seek(seconds: number): void;
  seekBy(deltaSeconds: number): void;
  /** setSetting('volume', volume). */
  setVolume(volume: number): void;
  nudgeVolume(delta: number): void;
  toggleMute(): void;
  nudgeAvOffset(deltaMs: number): void;
}

/** Phase 4 */
export interface LibraryActions {
  savePreset(): void;
  savePresetAs(name: string): void;
  renamePreset(id: string, name: string): void;
  deletePreset(id: string): void;
  toggleFavourite(id: string): void;
  applyFavourite(slot: number): void;
  importFile(file: File): void;
  exportPresets(ids: readonly string[] | 'all'): void;
  copyShareLink(): void;
  nextPalette(): void;
  savePalette(name: string): void;
}

/** Phase 3: the local API's health and the cached-track history. */
export interface HistoryActions {
  /** Removes a cached track (disk included), then refreshes the history. */
  deleteHistory(id: VideoId): void;
  /** Re-reads health and history (boot, the banner's Retry, after a YouTube load). */
  refreshBackend(): void;
}

/** Phase 7 */
export interface QueueActions {
  enqueue(source: TrackSource): void;
  playNext(): void;
  dequeue(index: number): void;
  moveInQueue(from: number, to: number): void;
}

/** Phase 8 */
export interface ExportActions {
  startExport(options: ExportOptions): void;
  cancelExport(): void;
}

/** The actions available so far: widened by one `& Group` per phase. */
export type Actions = PresetActions &
  SettingsActions &
  ViewActions &
  PlaybackActions &
  HistoryActions;

/** Runs one cancellable track load at a time (app/session.ts). */
export interface Session {
  /**
   * Unloads the current track (the demo takes over), then source → player → duration check →
   * decode → analysis → activation → play. Errors land in state.error (status 'error'); a
   * cancel or a newer load returns quietly. An unsupported file is refused before anything
   * stops: a toast while a track plays or loads, the error card otherwise. Never rejects.
   */
  load(source: TrackSource): Promise<void>;
  /** Aborts the running load (no-op otherwise); the landing screen comes back. */
  cancel(): void;
  /** Loads the last source again (after an error). */
  retry(): void;
}

/** Runs inside frameStep after sampling and before rendering. The Director lands here (Phase 9). */
export type FrameHook = (tick: Tick, frame: Readonly<FeatureFrame>) => void;

/** THE per-frame step, shared by the realtime loop and the exporter. */
export interface FrameStep {
  step(tick: Tick): void;
  setSampler(sampler: FeatureSampler): void;
  addHook(hook: FrameHook): () => void;
}
