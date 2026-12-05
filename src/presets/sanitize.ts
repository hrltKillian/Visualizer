// Total validation of untrusted presets (autosave, library, files, share links): never throws.
import { MAX_LAYERS } from '../../shared/limits.ts';
import { isHexColor } from '../color/oklab.ts';
import { PALETTE_SCHEMA } from '../color/palette.params.ts';
import {
  DEFAULT_PALETTE_ID,
  getPalette,
  MAX_PALETTE_STOPS,
  MIN_PALETTE_STOPS,
} from '../color/palettes.ts';
import { POST_SCHEMA } from '../engine/post.params.ts';
import { fullSchema, getLayerMeta } from '../layers/catalog.ts';
import type { LayerMeta } from '../layers/types.ts';
import { sanitizeState } from '../params/sanitize.ts';
import { defaultState } from '../params/schema.ts';
import {
  type CustomPalette,
  type LayerConfig,
  type PaletteConfig,
  PRESET_FORMAT,
  PRESET_VERSION,
  type Preset,
} from './types.ts';

type UnknownRecord = Readonly<Record<string, unknown>>;

/** What sanitize needs from the catalogs, injectable so tests do not depend on the real ones. */
export interface PresetDeps {
  layer(id: string): LayerMeta | undefined;
  isPaletteId(id: string): boolean;
}

export const DEFAULT_DEPS: PresetDeps = {
  layer: getLayerMeta,
  isPaletteId: (id) => getPalette(id) !== undefined,
};

const DEFAULT_NAME = 'Untitled';
const MAX_NAME_LENGTH = 60;
const DEFAULT_SEED = 1;
const MAX_UINT32 = 0xffff_ffff;
const PALETTE_SOURCES: readonly PaletteConfig['source'][] = ['library', 'cover', 'custom'];

/** A JSON object (arrays excluded). */
export function isRecord(raw: unknown): raw is UnknownRecord {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

function fields(raw: unknown): UnknownRecord {
  return isRecord(raw) ? raw : {};
}

/** A fresh layer with the variant's defaults (UI "add layer" and builtins). */
export function defaultLayerConfig(meta: LayerMeta, uid: string): LayerConfig {
  return { uid, variant: meta.id, enabled: true, state: defaultState(fullSchema(meta)) };
}

export function sanitizePreset(raw: unknown, deps: PresetDeps = DEFAULT_DEPS): Preset {
  const input = fields(raw);
  return {
    format: PRESET_FORMAT,
    version: PRESET_VERSION,
    name: sanitizeName(input.name),
    seed: sanitizeSeed(input.seed),
    layers: sanitizeLayers(input.layers, deps),
    post: sanitizeState(POST_SCHEMA, input.post),
    palette: sanitizePalette(input.palette, deps),
  };
}

function sanitizeName(raw: unknown): string {
  // Cut by code points so an emoji is never split; trim again in case the cut ends on a space.
  const text = typeof raw === 'string' ? raw.trim() : '';
  const name = Array.from(text).slice(0, MAX_NAME_LENGTH).join('').trim();
  return name === '' ? DEFAULT_NAME : name;
}

function sanitizeSeed(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_UINT32
    ? raw
    : DEFAULT_SEED;
}

/** Unknown variants are dropped (removed from the catalog, or mistyped), then the stack is capped. */
function sanitizeLayers(raw: unknown, deps: PresetDeps): LayerConfig[] {
  const known: { input: UnknownRecord; meta: LayerMeta }[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const input = fields(item);
    const meta = typeof input.variant === 'string' ? deps.layer(input.variant) : undefined;
    if (meta) known.push({ input, meta });
    if (known.length === MAX_LAYERS) break;
  }
  const uids = uniqueUids(known.map(({ input }) => input.uid));
  return known.map(({ input, meta }, index) => ({
    uid: uids[index] as string,
    variant: meta.id,
    enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    state: sanitizeState(fullSchema(meta), input.state),
  }));
}

/**
 * The first holder of a valid uid keeps it (the engine keys layer instances by uid); missing or
 * duplicate ones become 'l<index>', bumped past any uid already taken.
 */
function uniqueUids(raw: readonly unknown[]): string[] {
  const taken = new Set<string>();
  const kept = raw.map((uid) => {
    if (typeof uid !== 'string' || uid === '' || taken.has(uid)) return null;
    taken.add(uid);
    return uid;
  });
  return kept.map((uid, index) => {
    if (uid !== null) return uid;
    let n = index;
    while (taken.has(`l${n}`)) n++;
    taken.add(`l${n}`);
    return `l${n}`;
  });
}

function sanitizePalette(raw: unknown, deps: PresetDeps): PaletteConfig {
  const input = fields(raw);
  const custom = sanitizeCustomPalette(input.custom);
  const source = PALETTE_SOURCES.find((option) => option === input.source) ?? 'library';
  return {
    // 'custom' without valid colours would leave nothing to draw: fall back to the library.
    source: source === 'custom' && custom === null ? 'library' : source,
    libraryId:
      typeof input.libraryId === 'string' && deps.isPaletteId(input.libraryId)
        ? input.libraryId
        : DEFAULT_PALETTE_ID,
    custom,
    state: sanitizeState(PALETTE_SCHEMA, input.state),
  };
}

/** All or nothing: a half-valid palette is not the one the author saw. Hex is lower-cased. */
function sanitizeCustomPalette(raw: unknown): CustomPalette | null {
  const { stops, background, accent } = fields(raw);
  if (!Array.isArray(stops) || stops.length < MIN_PALETTE_STOPS || stops.length > MAX_PALETTE_STOPS)
    return null;
  if (!stops.every(isHexColor) || !isHexColor(background) || !isHexColor(accent)) return null;
  return {
    stops: stops.map((stop) => stop.toLowerCase()),
    background: background.toLowerCase(),
    accent: accent.toLowerCase(),
  };
}
