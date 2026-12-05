// spectrum.ringWave: the polar curve r = radius + amplitude · spectrum(mirror(θ)) drawn as an
// anti-aliased glowing line with a soft HDR halo. Echo rings expand from the trigger's recent event
// times, each shaped by the spectrum heard at its hit: radius = f(time − eventTime), so the layer
// stays stateless and seek-safe.
import {
  abs,
  atan,
  clamp,
  dFdx,
  dFdy,
  exp,
  exp2,
  Fn,
  float,
  floor,
  If,
  Loop,
  length,
  max,
  min,
  smoothstep,
  uniformArray,
  vec2,
  vec4,
} from 'three/tsl';
import type { Node, UniformArrayNode } from 'three/webgpu';
import { BAND_COUNT } from '../../analysis/types.ts';
import { historyAt, spectrumAt } from '../../gpu/tsl/audio.ts';
import { createFullscreenLayer } from '../../gpu/tsl/fullscreen.ts';
import { centeredUV, pixelSize, px } from '../../gpu/tsl/space.ts';
import type { LayerImpl, SharedNodes } from '../types.ts';
import { param } from '../uniforms.ts';
import { RING_WAVE_META } from './ringWave.params.ts';

const TAU = Math.PI * 2;
/** FeatureFrame.recent holds the last 8 events; −1e3 marks an empty slot. */
const ECHO_SLOTS = 8;
const NO_EVENT = -1e3;
const ECHO_LIFE_S = 1.8;
/** How far an echo travels past the ring (short-side units), with an ease-out of ECHO_EASE_S. */
const ECHO_REACH = 0.9;
const ECHO_EASE_S = 0.6;
/** Beyond this distance (short-side units) from its reach an echo adds nothing: skipped. */
const ECHO_MARGIN = 0.05;
/** Echo line width at birth, reference px; it doubles as it fades. */
const ECHO_WIDTH_PX = 1.2;
const HALO_PX = 16;
/** HDR gains: the core blooms, the halo stays a soft neon spill. */
const CORE_GAIN = 2.2;
const HALO_GAIN = 0.28;
const ECHO_GAIN = 0.6;
/**
 * The line's pixel distance is |g| / |∇g|; near the centre ∇θ explodes, so the slope correction is
 * capped (in pixels per pixel): no false line appears in the middle of the ring.
 */
const MAX_SLOPE = 4;

/** Catmull-Rom through the band levels: the curve stays smooth (C1) between bands. */
function smoothSpectrum(shared: SharedNodes) {
  return Fn(
    ([band]: [Node<'float'>]) => {
      const base = floor(clamp(band, 0, BAND_COUNT - 1));
      const t = band.sub(base);
      const p0 = spectrumAt(shared, base.sub(1));
      const p1 = spectrumAt(shared, base);
      const p2 = spectrumAt(shared, base.add(1));
      const p3 = spectrumAt(shared, base.add(2));
      const c3 = p1.sub(p2).mul(3).add(p3).sub(p0);
      const c2 = p0.mul(2).sub(p1.mul(5)).add(p2.mul(4)).sub(p3);
      const c1 = p2.sub(p0);
      return max(p1.add(t.mul(c1.add(t.mul(c2.add(t.mul(c3))))).mul(0.5)), 0);
    },
    { band: 'float', return: 'float' },
  );
}

/** Where a pixel sits relative to the ring (polar, short-side units). */
interface Polar {
  r: Node<'float'>;
  /** Mirrored band under the pixel's angle. */
  band: Node<'float'>;
  radius: Node<'float'>;
  amplitude: Node<'float'>;
}

/**
 * Light of the echo rings: each event time in `times` (heard seconds) expands a ring shaped by the
 * spectrum heard at that hit. The loop and the age test are uniform; the per-pixel test around it
 * only guards texel loads, which are legal off uniform control flow. A Fn gives Loop/If a stack.
 */
function echoLight(
  shared: SharedNodes,
  times: UniformArrayNode<'float'>,
  count: Node<'float'>,
  { r, band, radius, amplitude }: Polar,
): Node<'float'> {
  const pixel = pixelSize(shared.resolution);
  return Fn(() => {
    const sum = float(0).toVar();
    Loop(min(count, ECHO_SLOTS).toInt(), ({ i }) => {
      const at = times.element(i);
      const age = shared.time.sub(at);
      If(age.greaterThanEqual(0).and(age.lessThan(ECHO_LIFE_S)), () => {
        const fade = age.div(ECHO_LIFE_S).oneMinus();
        const base = exp(age.div(-ECHO_EASE_S)).oneMinus().mul(ECHO_REACH).add(radius);
        const shapeReach = amplitude.mul(fade);
        If(abs(r.sub(base)).lessThan(shapeReach.add(ECHO_MARGIN)), () => {
          const ring = base.add(historyAt(shared, at, band).mul(shapeReach));
          const width = px(shared.resolution, fade.oneMinus().add(1).mul(ECHO_WIDTH_PX));
          const distance = abs(r.sub(ring)).div(pixel);
          sum.addAssign(exp(distance.div(width).negate()).mul(fade.mul(fade)));
        });
      });
    });
    return sum;
  })();
}

export const RING_WAVE: LayerImpl = {
  meta: RING_WAVE_META,
  create({ shared, palette, u }) {
    const { resolution } = shared;
    const echoTimes = uniformArray<'float'>(new Array<number>(ECHO_SLOTS).fill(NO_EVENT), 'float');
    const p = centeredUV(resolution).toVar();
    // Turns, mirrored per fold: the curve closes on itself whatever the symmetry. The smoothstep
    // flattens the band axis at the mirror points, so the curve has no kink there.
    const folds = exp2(param(u, 'symmetry'));
    const turn = atan(p.y, p.x).div(TAU).add(param(u, 'rotation')).mul(folds).fract();
    const polar: Polar = {
      r: length(p).toVar(),
      band: smoothstep(0, 1, abs(turn.mul(2).sub(1)))
        .mul(BAND_COUNT - 1)
        .toVar(),
      radius: param(u, 'radius'),
      amplitude: param(u, 'amplitude'),
    };
    const level = smoothSpectrum(shared)(polar.band).toVar();

    const pixel = pixelSize(resolution);
    const g = polar.r.sub(polar.radius.add(polar.amplitude.mul(level)));
    const radial = abs(g).div(pixel);
    // The core is anti-aliased on the true (slope-corrected) distance; the wide halo keeps the
    // radial one, which the linear correction would overshoot far from steep stretches.
    const slope = clamp(length(vec2(dFdx(g), dFdy(g))).div(pixel), 1, MAX_SLOPE);
    const halfWidth = max(px(resolution, param(u, 'lineWidth')).mul(0.5), 0.5);
    const core = halfWidth.add(0.5).sub(radial.div(slope)).saturate();
    const halo = exp(radial.div(px(resolution, HALO_PX)).negate());
    const echo = echoLight(shared, echoTimes, param(u, 'echoes'), polar);

    const light = core
      .mul(CORE_GAIN)
      .add(halo.mul(HALO_GAIN))
      .mul(level.mul(0.9).add(0.55))
      .add(echo.mul(ECHO_GAIN))
      .mul(shared.glow);
    const color = palette(
      polar.band
        .div(BAND_COUNT - 1)
        .mul(0.45)
        .add(0.5),
    );
    const coverage = core.add(halo.mul(HALO_GAIN)).add(echo).saturate();
    const layer = createFullscreenLayer(vec4(color.mul(light), coverage));

    return {
      ...layer,
      update(frame) {
        const { recent } = frame.events('trigger');
        const slots = echoTimes.array as number[];
        for (let k = 0; k < ECHO_SLOTS; k++) slots[k] = recent[k] ?? NO_EVENT;
      },
    };
  },
};
