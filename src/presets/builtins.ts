// Built-in presets (read-only, 'builtin:<slug>'): variant defaults plus a few typed overrides,
// sanitized once here so each one is a sanitize fixed point (tests/architecture.test.ts) and its
// golden fixture in ./fixtures parses back to it (builtins.test.ts).
import { PALETTE_SCHEMA } from '../color/palette.params.ts';
import { POST_SCHEMA } from '../engine/post.params.ts';
import { AURORA_META } from '../layers/background/aurora.params.ts';
import type { COMMON_LAYER_PARAMS } from '../layers/common.params.ts';
import { KICK_BURSTS_META } from '../layers/particles/kickBursts.params.ts';
import { RADIAL_BARS_META } from '../layers/spectrum/radialBars.params.ts';
import { RING_WAVE_META } from '../layers/spectrum/ringWave.params.ts';
import type { LayerMeta } from '../layers/types.ts';
import { defaultState } from '../params/schema.ts';
import type { ParamSchema, ParamState, ValuesOf } from '../params/types.ts';
import { defaultLayerConfig, sanitizePreset } from './sanitize.ts';
import { type LayerConfig, PRESET_FORMAT, PRESET_VERSION, type Preset } from './types.ts';

export interface BuiltinPreset {
  id: `builtin:${string}`;
  preset: Preset;
}

/** Typed value overrides: a misspelt key or a wrong option fails to compile. */
type Overrides<S extends ParamSchema> = Partial<ValuesOf<S>>;

interface BuiltinSpec {
  slug: string;
  name: string;
  seed: number;
  layers: LayerConfig[];
  libraryId: string;
  post?: Overrides<typeof POST_SCHEMA>;
}

function withValues(state: ParamState, values: object): ParamState {
  return { ...state, values: { ...state.values, ...values } };
}

function layer<M extends LayerMeta>(
  meta: M,
  uid: string,
  values: Overrides<typeof COMMON_LAYER_PARAMS & M['params']> = {},
): LayerConfig {
  const config = defaultLayerConfig(meta, uid);
  return { ...config, state: withValues(config.state, values) };
}

function builtin({ slug, name, seed, layers, libraryId, post = {} }: BuiltinSpec): BuiltinPreset {
  const preset = sanitizePreset({
    format: PRESET_FORMAT,
    version: PRESET_VERSION,
    name,
    seed,
    layers,
    post: withValues(defaultState(POST_SCHEMA), post),
    palette: { source: 'library', libraryId, custom: null, state: defaultState(PALETTE_SCHEMA) },
  });
  return { id: `builtin:${slug}`, preset };
}

/** In library order (P / Shift+P cycle through them). */
export const BUILTIN_PRESETS: readonly BuiltinPreset[] = [
  builtin({
    slug: 'halo',
    name: 'Halo',
    seed: 0x4a1f_0001,
    libraryId: 'neon-night',
    // Short afterglow: the bars and sparks move fast, long trails would smear them into a haze.
    post: { trails: 0.06 },
    layers: [
      layer(AURORA_META, 'aurora'),
      layer(RADIAL_BARS_META, 'bars'),
      layer(KICK_BURSTS_META, 'sparks'),
    ],
  }),
  builtin({
    slug: 'ring-pulse',
    name: 'Ring Pulse',
    seed: 0x7c2b_0002,
    libraryId: 'ice',
    // No afterglow: on thin moving lines it stacks frame-rate contours instead of a smooth trail.
    post: { trails: 0 },
    layers: [
      layer(AURORA_META, 'aurora', { brightness: 0.2, warp: 1.2, colorPos: 0.2, scale: 1.3 }),
      layer(RING_WAVE_META, 'ring'),
      // Snares answer the kick echoes: a slow, sparse drift of fine glitter.
      layer(KICK_BURSTS_META, 'sparks', {
        trigger: 'snare',
        burst: 0.03,
        speed: 1.4,
        drag: 1,
        life: 1.8,
        size: 1.5,
        turbulence: 0.9,
      }),
    ],
  }),
];

export const DEFAULT_PRESET_ID: BuiltinPreset['id'] = 'builtin:halo';

const BY_ID: ReadonlyMap<string, Preset> = new Map(
  BUILTIN_PRESETS.map(({ id, preset }) => [id, preset]),
);

export function getBuiltin(id: string): Preset | undefined {
  return BY_ID.get(id);
}
