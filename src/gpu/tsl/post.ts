// Post-process building blocks that must stay deterministic: the trail (no AfterImageNode: no reset
// and a hard 0.1 mask), frame-seeded grain (no film(): it reads TSL time) and the vignette.
import {
  hash,
  length,
  max,
  screenCoordinate,
  smoothstep,
  texture,
  uint,
  uniform,
  uv,
  vec4,
} from 'three/tsl';
import type { Node, Renderer, TextureNode } from 'three/webgpu';
import { HalfFloatType, NodeMaterial, QuadMesh, RenderTarget } from 'three/webgpu';

/** Seconds of afterglow per unit of the `trails` param (e-folding time = trails × 1.2 s). */
const TRAIL_SECONDS = 1.2;

/**
 * Per-frame trail decay for a frame step `dt` (seconds) and a `trails` amount (0..0.95): the old
 * image keeps exp(−dt / (trails × 1.2)) of its value, so the afterglow is frame-rate independent.
 * 0 turns trails off.
 */
export function trailDamp(dt: number, trails: number): number {
  return trails > 0 ? Math.exp(-dt / (trails * TRAIL_SECONDS)) : 0;
}

export interface Trail {
  /** The latest trail frame (linear HDR): the input of the rest of the chain. */
  readonly output: TextureNode;
  /** Renders out = max(input, previous × damp) at width × height pixels (damp from trailDamp). */
  render(renderer: Renderer, width: number, height: number, damp: number): void;
  /** Forgets the history: the next render starts from the input alone. */
  clear(): void;
  dispose(): void;
}

/**
 * Ping-pong afterglow of `input` (linear HDR). Rendering pulls `input`'s own passes first, since
 * their updateBefore runs once per frame.
 */
export function createTrail(input: Node<'vec4'>): Trail {
  const options = { type: HalfFloatType, depthBuffer: false };
  let read = new RenderTarget(1, 1, options);
  let write = new RenderTarget(1, 1, options);
  const previous = texture(read.texture);
  const output = texture(write.texture);
  const damp = uniform(0);
  const material = new NodeMaterial();
  material.fragmentNode = max(input, previous.mul(damp));
  const quad = new QuadMesh(material);
  let needsClear = true;
  return {
    output,
    render(renderer, width, height, dampValue) {
      read.setSize(width, height);
      write.setSize(width, height);
      if (needsClear) {
        renderer.setRenderTarget(read);
        renderer.clear();
        needsClear = false;
      }
      damp.value = dampValue;
      previous.value = read.texture;
      renderer.setRenderTarget(write);
      quad.render(renderer);
      renderer.setRenderTarget(null);
      output.value = write.texture;
      [read, write] = [write, read];
    },
    clear() {
      needsClear = true;
    },
    dispose() {
      read.dispose();
      write.dispose();
      material.dispose();
    },
  };
}

/**
 * Display-referred finish (after tone mapping): monochrome grain of `amount` (0..0.3, peak-to-peak)
 * seeded by pixel and `frameSeed` (never TSL time, so an export is reproducible), plus a ±0.5/255
 * dither that hides 8-bit banding in dark gradients. Alpha is forced to 1.
 */
export function grainDither(
  color: Node<'vec4'>,
  amount: Node<'float'>,
  frameSeed: Node<'uint'>,
): Node<'vec4'> {
  const seed = screenCoordinate.x
    .toUint()
    .add(screenCoordinate.y.toUint().mul(uint(65536)))
    .add(frameSeed.mul(uint(0x9e3779b9)));
  const grain = hash(seed).sub(0.5).mul(amount);
  const dither = hash(seed.bitXor(uint(0x5bd1e995)))
    .sub(0.5)
    .div(255);
  return vec4(color.rgb.add(grain).add(dither), 1);
}

/**
 * Darkens the frame edges: `amount` (0..1) is the darkening at the corners, none inside a central
 * ellipse following the frame's aspect. Display-referred (after tone mapping).
 */
export function vignette(color: Node<'vec4'>, amount: Node<'float'>): Node<'vec4'> {
  // 0 at the centre, 1 at the corners.
  const distance = length(uv().sub(0.5)).mul(Math.SQRT2);
  const shade = smoothstep(0.35, 1, distance).mul(amount).oneMinus();
  return vec4(color.rgb.mul(shade), color.a);
}
