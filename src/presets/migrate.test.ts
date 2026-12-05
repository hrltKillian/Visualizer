import { describe, expect, it } from 'vitest';
import { MIGRATIONS, type Migration, migrate } from './migrate.ts';
import { PRESET_VERSION } from './types.ts';

describe('MIGRATIONS', () => {
  it('has exactly one step per version below PRESET_VERSION', () => {
    const expected = Array.from({ length: PRESET_VERSION - 1 }, (_, i) => String(i + 1));
    expect(Object.keys(MIGRATIONS)).toEqual(expected);
  });
});

describe('migrate', () => {
  it('passes a current preset through untouched', () => {
    const raw = { version: PRESET_VERSION, name: 'x' };
    const result = migrate(raw);
    expect(result).toEqual({ ok: true, value: raw });
    expect(result.ok && result.value).toBe(raw);
  });

  it('rejects a missing or malformed version', () => {
    for (const version of [
      undefined,
      null,
      '1',
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(migrate({ version })).toEqual({ ok: false, error: 'invalid' });
    }
  });

  it('refuses presets from a newer version', () => {
    for (const version of [PRESET_VERSION + 1, 999]) {
      expect(migrate({ version })).toEqual({ ok: false, error: 'newer' });
    }
  });

  it('chains the steps from the preset version up to the latest', () => {
    const steps: Record<number, Migration> = {
      1: (raw) => ({ ...raw, trail: [...(raw.trail as number[]), 1] }),
      2: (raw) => ({ ...raw, trail: [...(raw.trail as number[]), 2] }),
    };
    expect(migrate({ version: 1, trail: [] }, steps, 3)).toEqual({
      ok: true,
      value: { version: 1, trail: [1, 2] },
    });
    expect(migrate({ version: 2, trail: [] }, steps, 3)).toEqual({
      ok: true,
      value: { version: 2, trail: [2] },
    });
  });

  it('refuses to skip a missing step', () => {
    const steps: Record<number, Migration> = { 2: (raw) => raw };
    expect(migrate({ version: 1 }, steps, 3)).toEqual({ ok: false, error: 'invalid' });
  });
});
