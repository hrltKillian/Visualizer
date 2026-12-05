// Palette LUT baking: stops interpolated in OKLab, optional crossfade to the next palette, then the
// living-colour tweaks (saturation, OKLCh hue rotation), gamut-mapped and sRGB-encoded. Runs every
// frame while the hue rotates: stops are parsed once per array and the loop allocates nothing.
import { clamp01, lerp } from '../core/math.ts';
import type { Vec3 } from './oklab.ts';
import { hexToOklab, linearToSrgb, oklabToLinearInGamut, toByte } from './oklab.ts';

export interface BakeOptions {
  /** OKLCh hue rotation in degrees. Default 0. */
  hueShiftDeg?: number;
  /** Chroma multiplier: 0 gives greys, 1 the palette as is. Default 1. */
  saturation?: number;
  /** Palette faded towards, sampled at the same position (palette crossfade). */
  to?: readonly string[];
  /** Crossfade amount towards `to`, 0..1. Default 0. */
  t?: number;
}

// Keyed by array identity: resolved palettes are immutable, so a stops array is parsed only once.
const parsed = new WeakMap<readonly string[], readonly Vec3[]>();
// Scratch triples (bakeLut is synchronous, never re-entered).
const lab: Vec3 = [0, 0, 0];
const other: Vec3 = [0, 0, 0];
const rgb: Vec3 = [0, 0, 0];

/**
 * Fills `target` (RGBA8, sRGB-encoded, alpha 255; size = target.length / 4) with the palette:
 * entry i samples the stops evenly at u = i / (size − 1), dark → bright.
 */
export function bakeLut(target: Uint8Array, stops: readonly string[], options?: BakeOptions): void {
  const base = parse(stops);
  const to = options?.to ? parse(options.to) : null;
  const t = clamp01(options?.t ?? 0);
  // Saturation and hue rotation are one 2×2 transform of (a, b): C × s and h + shift in OKLCh.
  const angle = ((options?.hueShiftDeg ?? 0) * Math.PI) / 180;
  const saturation = options?.saturation ?? 1;
  const cos = Math.cos(angle) * saturation;
  const sin = Math.sin(angle) * saturation;
  const last = (target.length >> 2) - 1;
  for (let i = 0; i <= last; i++) {
    const u = last > 0 ? i / last : 0;
    sample(base, u, lab);
    if (to && t > 0) lerp3(lab, sample(to, u, other), t, lab);
    const a = lab[1];
    lab[1] = a * cos - lab[2] * sin;
    lab[2] = a * sin + lab[2] * cos;
    writeEntry(target, i * 4, oklabToLinearInGamut(lab, rgb));
  }
}

function parse(stops: readonly string[]): readonly Vec3[] {
  let stopsLab = parsed.get(stops);
  if (!stopsLab) {
    if (stops.length === 0) throw new Error('A palette needs at least one stop');
    stopsLab = stops.map((hex) => hexToOklab(hex));
    parsed.set(stops, stopsLab);
  }
  return stopsLab;
}

/** OKLab at `u` (0..1) along evenly spaced stops. */
function sample(stops: readonly Vec3[], u: number, out: Vec3): Vec3 {
  const last = stops.length - 1;
  const p = clamp01(u) * last;
  const k = Math.max(0, Math.min(Math.floor(p), last - 1));
  // `parse` guarantees at least one stop; a single stop is its own upper neighbour.
  const lo = stops[k] as Vec3;
  return lerp3(lo, stops[k + 1] ?? lo, p - k, out);
}

function lerp3(a: Readonly<Vec3>, b: Readonly<Vec3>, t: number, out: Vec3): Vec3 {
  out[0] = lerp(a[0], b[0], t);
  out[1] = lerp(a[1], b[1], t);
  out[2] = lerp(a[2], b[2], t);
  return out;
}

function writeEntry(target: Uint8Array, offset: number, linear: Readonly<Vec3>): void {
  target[offset] = toByte(linearToSrgb(linear[0]));
  target[offset + 1] = toByte(linearToSrgb(linear[1]));
  target[offset + 2] = toByte(linearToSrgb(linear[2]));
  target[offset + 3] = 255;
}
