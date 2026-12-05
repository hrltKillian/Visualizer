// The whole-track spectrum on the GPU: one R32F texture read by gpu/tsl/audio.ts historyAt.
import { DataTexture, FloatType, NearestFilter, RedFormat } from 'three/webgpu';
import {
  ANALYSIS_HOP_S,
  HISTORY_FRAMES_PER_ROW,
  HISTORY_TEX_MAX_ROWS,
} from '../../shared/limits.ts';
import type { FeatureTimeline } from '../analysis/types.ts';
import { BAND_COUNT } from '../analysis/types.ts';

/** Texels per row: HISTORY_FRAMES_PER_ROW frames of BAND_COUNT bands (1024). */
export const HISTORY_WIDTH = HISTORY_FRAMES_PER_ROW * BAND_COUNT;

export interface HistoryLayout {
  data: Float32Array;
  width: number;
  height: number;
}

/**
 * Lays a frame-major spectrum (frames × BAND_COUNT) out in rows of HISTORY_FRAMES_PER_ROW frames.
 * Since a row is exactly that many frames, frame f band b lands at texel f × BAND_COUNT + b: the
 * data is a plain copy, zero-padded to a whole row (padding reads as silence). Never empty.
 */
export function packHistory(spectrum: Float32Array, frames: number): HistoryLayout {
  const height = Math.max(1, Math.ceil(frames / HISTORY_FRAMES_PER_ROW));
  if (height > HISTORY_TEX_MAX_ROWS) {
    throw new Error(`History texture needs ${height} rows (max ${HISTORY_TEX_MAX_ROWS})`);
  }
  const data = new Float32Array(HISTORY_WIDTH * height);
  data.set(spectrum.subarray(0, frames * BAND_COUNT));
  return { data, width: HISTORY_WIDTH, height };
}

/**
 * Builds the history texture of `timeline` (a silent single row for null). Nearest filtering:
 * historyAt interpolates by hand with texel loads, which also works where R32F cannot be filtered.
 */
export function createHistoryTexture(timeline: FeatureTimeline | null): DataTexture {
  // historyAt converts seconds to frames with the fixed analysis hop.
  if (timeline && Math.abs(timeline.hop - ANALYSIS_HOP_S) > 1e-9) {
    throw new Error(`Timeline hop ${timeline.hop} s differs from ${ANALYSIS_HOP_S} s`);
  }
  const { data, width, height } = packHistory(
    timeline?.spectrum ?? new Float32Array(0),
    timeline?.frames ?? 0,
  );
  const history = new DataTexture(data, width, height, RedFormat, FloatType);
  history.minFilter = NearestFilter;
  history.magFilter = NearestFilter;
  history.generateMipmaps = false;
  history.needsUpdate = true;
  return history;
}
