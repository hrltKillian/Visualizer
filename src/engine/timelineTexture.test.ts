import { describe, expect, it } from 'vitest';
import { HISTORY_FRAMES_PER_ROW, HISTORY_TEX_MAX_ROWS } from '../../shared/limits.ts';
import { BAND_COUNT } from '../analysis/types.ts';
import { HISTORY_WIDTH, packHistory } from './timelineTexture.ts';

/** frames × BAND_COUNT with value = frame × 1000 + band, so every texel is identifiable. */
function spectrum(frames: number): Float32Array {
  const data = new Float32Array(frames * BAND_COUNT);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < BAND_COUNT; b++) data[f * BAND_COUNT + b] = f * 1000 + b;
  }
  return data;
}

/** Same addressing as gpu/tsl/audio.ts historyAt. */
function texel(layout: { data: Float32Array; width: number }, frame: number, band: number) {
  const x = (frame % HISTORY_FRAMES_PER_ROW) * BAND_COUNT + band;
  const y = Math.floor(frame / HISTORY_FRAMES_PER_ROW);
  return layout.data[y * layout.width + x];
}

describe('packHistory', () => {
  it('is 1024 texels wide with one row per 16 frames', () => {
    const layout = packHistory(spectrum(40), 40);
    expect(HISTORY_WIDTH).toBe(1024);
    expect(layout.width).toBe(1024);
    expect(layout.height).toBe(3);
  });

  it('puts frame f, band b where historyAt reads it', () => {
    const layout = packHistory(spectrum(40), 40);
    for (const [frame, band] of [
      [0, 0],
      [15, 63],
      [16, 0],
      [39, 17],
    ] as const) {
      expect(texel(layout, frame, band)).toBe(frame * 1000 + band);
    }
  });

  it('pads the last row with silence', () => {
    const layout = packHistory(spectrum(40), 40);
    expect(texel(layout, 40, 0)).toBe(0);
    expect(texel(layout, 47, 63)).toBe(0);
  });

  it('keeps one silent row for an empty timeline', () => {
    const layout = packHistory(new Float32Array(0), 0);
    expect(layout.height).toBe(1);
    expect(layout.data.every((v) => v === 0)).toBe(true);
  });

  it('refuses a track longer than the texture cap', () => {
    const frames = (HISTORY_TEX_MAX_ROWS + 1) * HISTORY_FRAMES_PER_ROW;
    expect(() => packHistory(new Float32Array(0), frames)).toThrow(/rows/);
  });
});
