// spectrum.radialBars ("Halo Bars"): 128 instanced quads on a ring, each shading a capsule SDF
// (64 bands mirrored), with HDR tips and a soft neon spill, around one disc quad whose fresnel rim
// punches on hits. Everything leans back by `tilt` around an axis that drifts with the motion clock.
import {
  abs,
  clamp,
  cos,
  exp,
  float,
  fwidth,
  instanceIndex,
  length,
  max,
  min,
  positionGeometry,
  sin,
  smoothstep,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { BAND_COUNT } from '../../analysis/types.ts';
import { spectrumAt } from '../../gpu/tsl/audio.ts';
import { REFERENCE_SHORT_SIDE, toNdc } from '../../gpu/tsl/space.ts';
import { createQuadLayer, type QuadBatch } from '../quads.ts';
import type { LayerContext, LayerImpl, SharedNodes } from '../types.ts';
import { param } from '../uniforms.ts';
import { RADIAL_BARS_META } from './radialBars.params.ts';

const TAU = Math.PI * 2;
/** The 64 bands, mirrored: bass meets bass at the bottom, highs meet at the top. */
const BAR_COUNT = 2 * BAND_COUNT;
/** One reference pixel in short-side units. */
const REF_PX = 2 / REFERENCE_SHORT_SIDE;
/** Bar width as a share of its angular slot. */
const FILL = 0.5;
const MIN_LENGTH = 0.006;
/** Neon spill around each bar, short-side units (falls to exactly 0 at the quad edge). */
const SPILL = 8 * REF_PX;
const SPILL_GAIN = 0.25;
const BODY_GAIN = 0.75;
/** Disc radius as a share of the ring radius, and its rim line width. */
const DISC_SHARE = 0.84;
const RIM_WIDTH = 2.5 * REF_PX;
const RIM_SPILL = 14 * REF_PX;
const DISC_CORE = 0.12;
const DISC_FRESNEL = 0.9;
const RIM_GAIN = 1.6;
/** Perspective of the tilt (w = 1 + depth · PERSPECTIVE) and the tilt axis drift, turns/s. */
const PERSPECTIVE = 0.45;
const PRECESSION = 0.03;

type Vec2Node = Node<'vec2'>;

/** Rotates `p` by `angle` radians (counter-clockwise). */
function rotate(p: Vec2Node, angle: Node<'float'>): Vec2Node {
  const c = cos(angle);
  const s = sin(angle);
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
}

/**
 * Ring plane (short-side units) → clip space: leans back by `tilt` around an axis at `axis`
 * radians, with perspective through w. Rotations, a positive y scale and w > 0 keep every quad's
 * determinant positive (counter-clockwise, never culled).
 */
function project(
  shared: SharedNodes,
  p: Vec2Node,
  tilt: Node<'float'>,
  axis: Node<'float'>,
): Node<'vec4'> {
  const q = rotate(p, axis.negate());
  const leaned = vec3(q.x, q.y.mul(cos(tilt)), q.y.mul(sin(tilt)));
  const w = leaned.z.mul(PERSPECTIVE).add(1);
  return vec4(toNdc(shared.resolution, rotate(leaned.xy, axis)), 0, w);
}

/** Coverage of a signed distance `d` (negative inside), anti-aliased over one screen pixel. */
function coverage(d: Node<'float'>): Node<'float'> {
  return float(0.5)
    .sub(d.div(max(fwidth(d), 1e-6)))
    .saturate();
}

/** 1 at d ≤ 0, falling smoothly to exactly 0 at d = reach (no visible quad edge). */
function spill(d: Node<'float'>, reach: number): Node<'float'> {
  return max(d, 0).div(reach).oneMinus().saturate().pow(3);
}

/** The ring plane's placement, shared by the bars and the disc. */
interface Ring {
  radius: Node<'float'>;
  colorPos: Node<'float'>;
  place(p: Vec2Node): Node<'vec4'>;
}

/**
 * 128 capsules: instance i sits at angle i/128 from the bottom and reads band min(i, 127 − i).
 * Each quad covers its capsule plus the spill; the fragment shades the capsule SDF.
 */
function barBatch({ shared, palette, u }: LayerContext, ring: Ring): QuadBatch {
  const corner = positionGeometry.xy;
  const index = instanceIndex.toFloat();
  const band = min(index, float(BAR_COUNT - 1).sub(index));
  const level = spectrumAt(shared, band);
  const angle = index
    .add(0.5)
    .div(BAR_COUNT)
    .add(param(u, 'spin'))
    .mul(TAU)
    .sub(TAU / 4);
  const dir = vec2(cos(angle), sin(angle));
  // (perp, dir) has determinant +1: the quad keeps its winding.
  const perp = vec2(dir.y, dir.x.negate());
  const halfWidth = ring.radius.mul((TAU / BAR_COUNT) * FILL * 0.5);
  const barLength = param(u, 'barLength').mul(level).add(MIN_LENGTH);
  const margin = halfWidth.add(SPILL);
  const across = corner.x.mul(margin.mul(2));
  const along = corner.y
    .add(0.5)
    .mul(barLength.add(margin.mul(2)))
    .sub(margin);

  const local = varying(vec2(across, along));
  const end = varying(barLength);
  const tint = varying(
    palette(
      band
        .div(BAND_COUNT - 1)
        .mul(0.5)
        .add(ring.colorPos),
    ),
  );
  const capsule = length(vec2(local.x, local.y.sub(clamp(local.y, 0, end)))).sub(halfWidth);
  const tip = smoothstep(end.mul(0.35), end.add(halfWidth), local.y);
  const gain = varying(level)
    .mul(0.65)
    .add(0.35)
    .mul(BODY_GAIN)
    .mul(tip.mul(param(u, 'tipBoost')).mul(shared.glow).add(1));
  const light = coverage(capsule).add(spill(capsule, SPILL).mul(SPILL_GAIN));
  return {
    count: BAR_COUNT,
    vertex: ring.place(dir.mul(ring.radius.add(along)).add(perp.mul(across))),
    fragment: vec4(tint.mul(gain).mul(light), light),
  };
}

/** One quad: a faint glassy core, a fresnel rise towards the edge and a rim line that blooms. */
function discBatch({ shared, palette, u }: LayerContext, ring: Ring): QuadBatch {
  const discRadius = ring.radius.mul(DISC_SHARE);
  const position = positionGeometry.xy.mul(discRadius.add(RIM_SPILL).mul(2));
  const local = varying(position);
  const edge = length(local).sub(discRadius);
  const fresnel = length(local).div(discRadius).saturate().pow(4);
  const rim = exp(abs(edge).div(-RIM_WIDTH))
    .add(0.25)
    .mul(spill(abs(edge), RIM_SPILL));
  const light = coverage(edge)
    .mul(fresnel.mul(DISC_FRESNEL).add(DISC_CORE))
    .add(rim.mul(RIM_GAIN))
    .mul(param(u, 'discGlow'))
    .mul(shared.glow);
  const tint = varying(palette(ring.colorPos.add(0.35)));
  return {
    count: 1,
    vertex: ring.place(position),
    fragment: vec4(tint.mul(light), light.saturate()),
  };
}

export const RADIAL_BARS: LayerImpl = {
  meta: RADIAL_BARS_META,
  create(ctx) {
    const { shared, u } = ctx;
    const tilt = param(u, 'tilt');
    const axis = shared.motion.mul(PRECESSION * TAU);
    const ring: Ring = {
      radius: param(u, 'radius'),
      colorPos: param(u, 'colorPos'),
      place: (p) => project(shared, p, tilt, axis),
    };
    return createQuadLayer([discBatch(ctx, ring), barBatch(ctx, ring)]);
  },
};
