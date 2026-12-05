// The shared palette on the GPU: a 256×1 LUT re-baked on the CPU (OKLab) when the palette, its
// crossfade, the hue rotation or the saturation changes, plus the living-colour uniforms.
import { texture, uniform } from 'three/tsl';
import type { Node } from 'three/webgpu';
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three/webgpu';
import { bakeLut } from '../color/bake.ts';
import { hexToRgb, srgbToLinear, type Vec3 } from '../color/oklab.ts';
import { PALETTE_SCHEMA } from '../color/palette.params.ts';
import type { ResolvedPalette } from '../color/types.ts';
import { lerp, mod, smoothstep } from '../core/math.ts';
import { PALETTE_LUT_SIZE, paletteLookup } from '../gpu/tsl/palette.ts';
import { createParamSet } from '../params/paramSet.ts';
import type { ParamSet } from '../params/types.ts';

/** Default palette crossfade, seconds. */
export const DEFAULT_PALETTE_FADE_S = 0.8;

type PaletteKey = keyof typeof PALETTE_SCHEMA;

export interface PaletteGpu {
  /** Living colours (PALETTE_SCHEMA): the engine sets their state and evaluates them each frame. */
  readonly params: ParamSet;
  /** Linear RGB background and accent, following the crossfade. */
  readonly background: Readonly<Vec3>;
  readonly accent: Readonly<Vec3>;
  /** LayerContext.palette for a layer whose own paletteShift uniform is `layerShift`. */
  lookup(t: Node<'float'>, layerShift: Node<'float'>): Node<'vec3'>;
  /** Crossfades to `palette` over `fadeS` seconds (0 = cut). */
  setPalette(palette: ResolvedPalette, fadeS?: number): void;
  /** Advances the crossfade by `dt` (seconds) and applies the evaluated params. Allocation-free. */
  update(dt: number): void;
  dispose(): void;
}

/** The inputs of the last bake: the LUT is re-baked only when one of them changes. */
interface Baked {
  from: readonly string[];
  to: readonly string[] | null;
  t: number;
  hue: number;
  saturation: number;
}

interface Colours {
  stops: readonly string[];
  background: Vec3;
  accent: Vec3;
}

function hexToLinear(hex: string): Vec3 {
  const rgb = hexToRgb(hex);
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
}

function colours(palette: ResolvedPalette): Colours {
  return {
    stops: palette.stops,
    background: hexToLinear(palette.background),
    accent: hexToLinear(palette.accent),
  };
}

function lerpInto(out: Vec3, a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): void {
  out[0] = lerp(a[0], b[0], t);
  out[1] = lerp(a[1], b[1], t);
  out[2] = lerp(a[2], b[2], t);
}

export function createPaletteGpu(initial: ResolvedPalette): PaletteGpu {
  const params = createParamSet(PALETTE_SCHEMA);
  const get = (key: PaletteKey) => params.get(key);
  const data = new Uint8Array(PALETTE_LUT_SIZE * 4);
  const lut = new DataTexture(data, PALETTE_LUT_SIZE, 1, RGBAFormat, UnsignedByteType);
  // sRGB bytes: the sampler decodes them, so lookups return linear colour.
  lut.colorSpace = SRGBColorSpace;
  lut.minFilter = LinearFilter;
  lut.magFilter = LinearFilter;
  lut.wrapS = ClampToEdgeWrapping;
  lut.wrapT = ClampToEdgeWrapping;
  lut.generateMipmaps = false;
  const lutNode = texture(lut);
  const phase = uniform(0);
  const spread = uniform(1);
  const gain = uniform(1);

  let from = colours(initial);
  let to: Colours | null = null;
  let fadeDuration = 0;
  let fadeElapsed = 0;
  const background: Vec3 = [...from.background];
  const accent: Vec3 = [...from.accent];
  // What the LUT currently holds; NaN forces the first bake.
  const baked: Baked = { from: from.stops, to: null, t: 0, hue: Number.NaN, saturation: 1 };

  function bake(t: number, hue: number, saturation: number): void {
    const toStops = to?.stops ?? null;
    if (
      baked.from === from.stops &&
      baked.to === toStops &&
      baked.t === t &&
      baked.hue === hue &&
      baked.saturation === saturation
    ) {
      return;
    }
    bakeLut(data, from.stops, { hueShiftDeg: hue, saturation, to: toStops ?? undefined, t });
    lut.needsUpdate = true;
    baked.from = from.stops;
    baked.to = toStops;
    baked.t = t;
    baked.hue = hue;
    baked.saturation = saturation;
  }

  return {
    params,
    background,
    accent,
    lookup(t, layerShift) {
      return paletteLookup(lutNode, t, phase.add(layerShift), spread).mul(gain);
    },
    setPalette(palette, fadeS = DEFAULT_PALETTE_FADE_S) {
      // A fade interrupted midway restarts from its target: a short jump, never a third palette.
      if (to) from = to;
      to = colours(palette);
      fadeDuration = fadeS;
      fadeElapsed = 0;
    },
    update(dt) {
      let t = 0;
      if (to) {
        fadeElapsed += dt;
        if (fadeElapsed >= fadeDuration) {
          from = to;
          to = null;
        } else {
          t = smoothstep(0, 1, fadeElapsed / fadeDuration);
        }
      }
      lerpInto(background, from.background, to?.background ?? from.background, t);
      lerpInto(accent, from.accent, to?.accent ?? from.accent, t);
      bake(t, mod(get('hueShift'), 360), get('saturation'));
      // Drift is in cycles per minute; the mirrored LUT repeats every 2 units.
      phase.value = mod(get('shift') + get('drift') / 60, 2);
      spread.value = get('spread');
      gain.value = get('brightness');
    },
    dispose() {
      lut.dispose();
    },
  };
}
