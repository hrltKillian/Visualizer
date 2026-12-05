// Limits shared by the client and the local server (one source of truth).

/** Rows of the whole-track history texture: a safe maxTextureDimension2D on WebGPU and WebGL2. */
export const HISTORY_TEX_MAX_ROWS = 8192;

/** Analysis frames packed in one history-texture row (16 frames × 64 bands = 1024 texels). */
export const HISTORY_FRAMES_PER_ROW = 16;

/** Analysis hop in seconds (10 ms). Mirrors HOP / ANALYSIS_RATE in src/analysis/types.ts. */
export const ANALYSIS_HOP_S = 0.01;

/**
 * Longest accepted track, in seconds (20 min). Derived from the history-texture cap:
 * ceil(MAX_DURATION_S / ANALYSIS_HOP_S / HISTORY_FRAMES_PER_ROW) must be <= HISTORY_TEX_MAX_ROWS
 * (asserted by tests/architecture.test.ts).
 */
export const MAX_DURATION_S = 1200;

/** Disk cache cap for downloaded tracks (least recently played evicted first). */
export const CACHE_CAP_BYTES = 2 * 1024 ** 3;

/** Maximum user audio/visual offset, in milliseconds (±). */
export const AV_OFFSET_MS = 250;

/** Maximum number of layers in one preset. */
export const MAX_LAYERS = 8;
