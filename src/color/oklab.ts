// sRGB hex helpers and OKLab / OKLCh conversions (Björn Ottosson's matrices). Every conversion
// writes into an optional `out` triple (aliasing the input is safe): the palette LUT is re-baked
// every frame while the hue rotates, so the hot path never allocates.
import { clamp01, mod } from '../core/math.ts';

/** Three channels: sRGB or linear RGB (0..1), OKLab (L, a, b) or OKLCh (L, C, h in degrees). */
export type Vec3 = [number, number, number];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const DEG = Math.PI / 180;
// Tolerance for float rounding: in-gamut colours round-tripped through OKLab land a few ulps out.
const GAMUT_EPS = 1e-6;
// Chroma bisection steps: 2^-12 of the chroma is far below one 8-bit step.
const GAMUT_STEPS = 12;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value);
}

/**
 * '#rrggbb' (any case) → sRGB channels in 0..1. Throws on anything else: palettes reaching the
 * engine are sanitized upstream (isHexColor is the shared validator).
 */
export function hexToRgb(hex: string, out: Vec3 = [0, 0, 0]): Vec3 {
  if (!isHexColor(hex)) throw new Error(`Invalid hex colour: ${hex}`);
  const n = Number.parseInt(hex.slice(1), 16);
  out[0] = ((n >> 16) & 255) / 255;
  out[1] = ((n >> 8) & 255) / 255;
  out[2] = (n & 255) / 255;
  return out;
}

/** sRGB channels → lowercase '#rrggbb' (clamped to 0..1). */
export function rgbToHex(rgb: Readonly<Vec3>): string {
  return `#${rgb.map((c) => toByte(c).toString(16).padStart(2, '0')).join('')}`;
}

/** sRGB channel 0..1 → 0..255 integer (clamped, rounded). */
export function toByte(c: number): number {
  return Math.round(clamp01(c) * 255);
}

/** sRGB transfer function, decoding side (IEC 61966-2-1). */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** sRGB transfer function, encoding side. */
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

export function linearToOklab(rgb: Readonly<Vec3>, out: Vec3 = [0, 0, 0]): Vec3 {
  const [r, g, b] = rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

export function oklabToLinear(lab: Readonly<Vec3>, out: Vec3 = [0, 0, 0]): Vec3 {
  return labToLinear(lab[0], lab[1], lab[2], out);
}

/** '#rrggbb' → OKLab. */
export function hexToOklab(hex: string, out: Vec3 = [0, 0, 0]): Vec3 {
  hexToRgb(hex, out);
  out[0] = srgbToLinear(out[0]);
  out[1] = srgbToLinear(out[1]);
  out[2] = srgbToLinear(out[2]);
  return linearToOklab(out, out);
}

/** OKLab → OKLCh, hue in degrees within [0, 360). */
export function oklabToOklch(lab: Readonly<Vec3>, out: Vec3 = [0, 0, 0]): Vec3 {
  const [L, a, b] = lab;
  out[0] = L;
  out[1] = Math.hypot(a, b);
  out[2] = mod(Math.atan2(b, a) / DEG, 360);
  return out;
}

export function oklchToOklab(lch: Readonly<Vec3>, out: Vec3 = [0, 0, 0]): Vec3 {
  const [L, C, h] = lch;
  out[0] = L;
  out[1] = C * Math.cos(h * DEG);
  out[2] = C * Math.sin(h * DEG);
  return out;
}

/**
 * Gamut mapping: linear sRGB of an OKLab colour, with L and hue kept and the chroma bisected down
 * until every channel fits [0, 1]. L outside 0..1 has no in-gamut match and ends clamped.
 */
export function oklabToLinearInGamut(lab: Readonly<Vec3>, out: Vec3 = [0, 0, 0]): Vec3 {
  const L = lab[0];
  const a = lab[1];
  const b = lab[2];
  if (!inGamut(labToLinear(L, a, b, out))) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < GAMUT_STEPS; i++) {
      const k = (lo + hi) / 2;
      if (inGamut(labToLinear(L, a * k, b * k, out))) lo = k;
      else hi = k;
    }
    labToLinear(L, a * lo, b * lo, out);
  }
  out[0] = clamp01(out[0]);
  out[1] = clamp01(out[1]);
  out[2] = clamp01(out[2]);
  return out;
}

function labToLinear(L: number, a: number, b: number, out: Vec3): Vec3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return out;
}

function inGamut(rgb: Readonly<Vec3>): boolean {
  return fits(rgb[0]) && fits(rgb[1]) && fits(rgb[2]);
}

function fits(c: number): boolean {
  return c >= -GAMUT_EPS && c <= 1 + GAMUT_EPS;
}
