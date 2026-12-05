// How the engine applies an edited preset: uniforms only ('values') or rebuild + crossfade
// ('structure').
import { fullSchema } from '../layers/catalog.ts';
import { structuralKey } from '../params/schema.ts';
import { DEFAULT_DEPS, type PresetDeps } from './sanitize.ts';
import type { LayerConfig, Preset, PresetChange } from './types.ts';

type LayerDeps = Pick<PresetDeps, 'layer'>;

/**
 * 'structure': no previous preset, another seed, another (uid, variant, enabled) sequence or a
 * rebuild param changed. 'values': any other change of the look (params, mods, post, palette).
 * The name is not part of the look, so a rename alone is 'none'.
 */
export function classifyChange(
  prev: Preset | null,
  next: Preset,
  deps: LayerDeps = DEFAULT_DEPS,
): PresetChange {
  if (prev === null || isStructural(prev, next, deps)) return 'structure';
  const same =
    jsonEqual(prev.layers, next.layers) &&
    jsonEqual(prev.post, next.post) &&
    jsonEqual(prev.palette, next.palette);
  return same ? 'none' : 'values';
}

function isStructural(prev: Preset, next: Preset, deps: LayerDeps): boolean {
  if (prev.seed !== next.seed || prev.layers.length !== next.layers.length) return true;
  return next.layers.some((layer, i) =>
    layerIsStructural(prev.layers[i] as LayerConfig, layer, deps),
  );
}

function layerIsStructural(prev: LayerConfig, next: LayerConfig, deps: LayerDeps): boolean {
  if (prev.uid !== next.uid || prev.variant !== next.variant || prev.enabled !== next.enabled) {
    return true;
  }
  const meta = deps.layer(next.variant);
  // Unknown variants never reach the engine (sanitize drops them): nothing to rebuild.
  if (!meta) return false;
  const schema = fullSchema(meta);
  return structuralKey(schema, prev.state.values) !== structuralKey(schema, next.state.values);
}

/** Deep equality of JSON-shaped data (key order ignored), enough for sanitized presets. */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Readonly<Record<string, unknown>>;
  const right = b as Readonly<Record<string, unknown>>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]))
  );
}
