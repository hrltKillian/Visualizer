// Preset migrations on the raw JSON, before sanitize: renames and meaning changes only (docs §18.5).
import { PRESET_VERSION } from './types.ts';

export type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

export type MigrateResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: 'newer' | 'invalid' };

/** MIGRATIONS[n] upgrades a version-n preset to n + 1. Pure and total; never edit a published one. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

/** Brings a raw preset up to `latest`. The step table and target are injectable for tests only. */
export function migrate(
  raw: Record<string, unknown>,
  steps: Readonly<Record<number, Migration>> = MIGRATIONS,
  latest: number = PRESET_VERSION,
): MigrateResult {
  const { version } = raw;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'invalid' };
  }
  if (version > latest) return { ok: false, error: 'newer' };
  let value = raw;
  for (let from = version; from < latest; from++) {
    const step = steps[from];
    // A gap in the table would silently skip a rename: refuse instead.
    if (!step) return { ok: false, error: 'invalid' };
    value = step(value);
  }
  return { ok: true, value };
}
