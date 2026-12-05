// Audio as TSL reads. The engine writes SharedNodes once per frame; layers sample them here only.
import { clamp, float, floor, int, ivec2, min, mix, select } from 'three/tsl';
import type { Node, UniformArrayNode } from 'three/webgpu';
import { ANALYSIS_HOP_S, HISTORY_FRAMES_PER_ROW } from '../../../shared/limits.ts';
import { BAND_COUNT, WAVE_SIZE } from '../../analysis/types.ts';
import type { SharedNodes } from '../../layers/types.ts';
import { textureSize2D } from './sample.ts';

/** Scalars packed in one vec4 element of the spectrum and waveform uniform arrays. */
export const PACK_LANES = 4;

/** Scalar `index` (int, in range) of an array packing PACK_LANES scalars per vec4. */
function packedAt(array: UniformArrayNode<'vec4'>, index: Node<'int'>): Node<'float'> {
  const element = array.element(index.div(int(PACK_LANES)));
  const lane = index.mod(int(PACK_LANES));
  return select(
    lane.equal(0),
    element.x,
    select(lane.equal(1), element.y, select(lane.equal(2), element.z, element.w)),
  );
}

/** Linear read of `count` packed scalars at fractional index `x`, clamped to [0, count − 1]. */
function packedLerp(
  array: UniformArrayNode<'vec4'>,
  count: number,
  x: Node<'float'>,
): Node<'float'> {
  const position = clamp(x, 0, count - 1);
  const base = floor(position);
  const i1 = min(base.add(1), count - 1);
  return mix(packedAt(array, base.toInt()), packedAt(array, i1.toInt()), position.sub(base));
}

/**
 * Current spectrum level (0..1, enveloped) at fractional `band` in [0, BAND_COUNT): band 0 is
 * 30 Hz, band 63 is 16 kHz, log-spaced. Linear between bands, clamped at the ends.
 */
export function spectrumAt(shared: SharedNodes, band: Node<'float'>): Node<'float'> {
  return packedLerp(shared.spectrum, BAND_COUNT, band);
}

/**
 * Current waveform (−1..1, trigger-stabilised) at fractional sample index `i` in [0, WAVE_SIZE).
 * Linear between samples, clamped at the ends.
 */
export function waveAt(shared: SharedNodes, i: Node<'float'>): Node<'float'> {
  return packedLerp(shared.waveform, WAVE_SIZE, i);
}

/**
 * Whole-track spectrum (0..1, not enveloped) at track time `t` (seconds, any value: look-ahead
 * included) and fractional `band` in [0, BAND_COUNT). Bilinear over frames (ANALYSIS_HOP_S apart)
 * and bands, with 4 texel loads: no float filtering needed, so it works on WebGL2. Before 0 and
 * after the end it reads silence (0).
 */
export function historyAt(
  shared: SharedNodes,
  t: Node<'float'>,
  band: Node<'float'>,
): Node<'float'> {
  const history = shared.history;
  const slots = float(textureSize2D(history).y).mul(HISTORY_FRAMES_PER_ROW);
  // `frame` is a whole number. Outside the texture it reads 0; inside, the last row is zero-padded.
  const texel = (frame: Node<'float'>, bandIndex: Node<'int'>): Node<'float'> => {
    const inside = frame.greaterThanEqual(0).and(frame.lessThan(slots));
    const index = clamp(frame, 0, slots.sub(1)).toInt();
    const x = index.mod(int(HISTORY_FRAMES_PER_ROW)).mul(BAND_COUNT).add(bandIndex);
    const y = index.div(int(HISTORY_FRAMES_PER_ROW));
    return select(inside, history.load(ivec2(x, y)).x, 0);
  };
  const framePosition = t.div(ANALYSIS_HOP_S);
  const frameBase = floor(framePosition);
  const nextFrame = frameBase.add(1);
  const bandPosition = clamp(band, 0, BAND_COUNT - 1);
  const bandBase = floor(bandPosition);
  const band0 = bandBase.toInt();
  const band1 = min(bandBase.add(1), BAND_COUNT - 1).toInt();
  const bandMix = bandPosition.sub(bandBase);
  const at0 = mix(texel(frameBase, band0), texel(frameBase, band1), bandMix);
  const at1 = mix(texel(nextFrame, band0), texel(nextFrame, band1), bandMix);
  return mix(at0, at1, framePosition.sub(frameBase));
}
