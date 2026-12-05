// The shared GPU inputs every layer may read, created once and written by the engine each frame.
import { texture, uniform, uniformArray } from 'three/tsl';
import type { Texture } from 'three/webgpu';
import { Vector2, Vector3, Vector4 } from 'three/webgpu';
import { BAND_COUNT, WAVE_SIZE } from '../analysis/types.ts';
import type { Vec3 } from '../color/oklab.ts';
import type { Tick } from '../core/types.ts';
import type { FeatureFrame } from '../features/types.ts';
import { PACK_LANES } from '../gpu/tsl/audio.ts';
import type { SharedNodes } from '../layers/types.ts';

export interface SharedInputs {
  readonly nodes: SharedNodes;
  /** Per-frame values: allocation-free. */
  update(tick: Tick, frame: Readonly<FeatureFrame>, motion: number, glow: number): void;
  /** Output size in pixels. */
  setResolution(width: number, height: number): void;
  /** Linear RGB (they follow the palette crossfade). */
  setPaletteColors(background: Readonly<Vec3>, accent: Readonly<Vec3>): void;
  /** Swaps in a new history texture and disposes the previous one. */
  setHistory(history: Texture): void;
  /** Frees the history texture (the only GPU resource held here). */
  dispose(): void;
}

function packedVectors(count: number): Vector4[] {
  return Array.from({ length: count / PACK_LANES }, () => new Vector4());
}

/** Copies `source` into vec4 elements, PACK_LANES scalars each (spectrum, waveform). */
function pack(target: readonly Vector4[], source: Float32Array): void {
  for (let i = 0; i < target.length; i++) {
    const offset = i * PACK_LANES;
    (target[i] as Vector4).set(
      source[offset] ?? 0,
      source[offset + 1] ?? 0,
      source[offset + 2] ?? 0,
      source[offset + 3] ?? 0,
    );
  }
}

export function createSharedInputs(history: Texture): SharedInputs {
  // Packed 4 per vec4: every uniform-array element takes a vec4 slot anyway (std140 padding).
  const spectrum = packedVectors(BAND_COUNT);
  const waveform = packedVectors(WAVE_SIZE);
  const time = uniform(0);
  const motion = uniform(0);
  const beatCount = uniform(0);
  const beatPhase = uniform(0);
  const glow = uniform(1);
  const frameSeed = uniform(0, 'uint');
  const resolution = uniform(new Vector2(1, 1));
  const paletteBg = uniform(new Vector3());
  const paletteAccent = uniform(new Vector3());
  const nodes: SharedNodes = {
    spectrum: uniformArray<'vec4'>(spectrum, 'vec4'),
    waveform: uniformArray<'vec4'>(waveform, 'vec4'),
    history: texture(history),
    time,
    motion,
    beatCount,
    beatPhase,
    glow,
    frameSeed,
    resolution,
    paletteBg,
    paletteAccent,
  };
  return {
    nodes,
    update(tick, frame, motionValue, glowValue) {
      pack(spectrum, frame.spectrum);
      pack(waveform, frame.waveform);
      time.value = tick.time;
      motion.value = motionValue;
      beatCount.value = frame.beat.count;
      beatPhase.value = frame.beat.phase;
      glow.value = glowValue;
      frameSeed.value = tick.frame >>> 0;
    },
    setResolution(width, height) {
      resolution.value.set(width, height);
    },
    setPaletteColors(background, accent) {
      paletteBg.value.set(background[0], background[1], background[2]);
      paletteAccent.value.set(accent[0], accent[1], accent[2]);
    },
    setHistory(next) {
      const previous = nodes.history.value;
      nodes.history.value = next;
      if (previous !== next) previous.dispose();
    },
    dispose() {
      nodes.history.value.dispose();
    },
  };
}
