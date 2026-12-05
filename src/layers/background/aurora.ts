// background.aurora: a 2-step domain-warped fbm (Quilez) stretched into vertical curtains whose
// folds glow in palette colour over the palette background. Half resolution (the compositor
// upsamples it bicubic): the field is smooth by design.
import { abs, length, max, min, mix, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { createFullscreenLayer } from '../../gpu/tsl/fullscreen.ts';
import { fbm } from '../../gpu/tsl/noise.ts';
import { centeredUV } from '../../gpu/tsl/space.ts';
import type { LayerImpl } from '../types.ts';
import { param } from '../uniforms.ts';
import { AURORA_META } from './aurora.params.ts';

/** Brightest linear channel of the curtains: foreground layers pop and the bloom never hazes. */
const CEILING = 0.55;
/** Lateral drift per unit of flow phase (the noise evolves along z meanwhile). */
const DRIFT = 0.4;
/** Final domain stretch: dense across, long vertically (curtains, not marble). */
const CURTAIN_STRETCH = vec2(1.3, 0.35);
/** Folds: thin ridges of the curtain field. */
const RIDGE_SHARPNESS = 6;
/** Ridge light outside the veil (where curtains hang), and the veil's own soft glow. */
const RIDGE_FLOOR = 0.15;
const VEIL_GLOW = 0.12;

/** Scales `color` so its brightest channel never exceeds CEILING (hue kept). */
function ceiling(color: Node<'vec3'>): Node<'vec3'> {
  const peak = max(max(color.r, color.g), max(color.b, 1e-4));
  return color.mul(min(peak, CEILING).div(peak));
}

export const AURORA: LayerImpl = {
  meta: AURORA_META,
  create({ shared, palette, u }) {
    const warp = param(u, 'warp');
    const flow = param(u, 'flow');
    const p = centeredUV(shared.resolution)
      .mul(param(u, 'scale'))
      .add(vec2(flow.mul(DRIFT), 0))
      .toVar();
    // Two warp steps: q bends the domain of r, r folds the curtains.
    const q = vec2(fbm(vec3(p, flow), 3), fbm(vec3(p.add(vec2(5.2, 1.3)), flow), 3)).toVar();
    const pq = p.add(q.mul(warp));
    const slow = flow.mul(1.3);
    const r = vec2(
      fbm(vec3(pq.add(vec2(1.7, 9.2)), slow), 3),
      fbm(vec3(pq.add(vec2(8.3, 2.8)), slow), 3),
    ).toVar();
    const curtain = fbm(
      vec3(p.mul(CURTAIN_STRETCH).add(r.mul(warp).mul(vec2(1, 0.3))), flow.mul(0.8)),
      4,
    ).toVar();
    const ridge = abs(curtain).oneMinus().pow(RIDGE_SHARPNESS);
    // Large-scale density: curtains hang in some regions and leave deep gaps elsewhere.
    const veil = smoothstep(-0.15, 0.55, q.x.add(r.y));
    const light = ridge.mul(mix(RIDGE_FLOOR, 1, veil)).add(veil.mul(VEIL_GLOW));
    const color = ceiling(palette(length(r).mul(0.6).add(param(u, 'colorPos'))));
    const amount = light.mul(param(u, 'brightness')).saturate();
    return createFullscreenLayer(vec4(mix(shared.paletteBg, color, amount), 1));
  },
};
