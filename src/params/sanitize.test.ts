import { describe, expect, it } from 'vitest';
import { sanitizeState, sanitizeValues } from './sanitize.ts';
import { defaultState, defaultValues, defineSchema } from './schema.ts';

const SCHEMA = defineSchema({
  size: {
    kind: 'number',
    label: 'Size',
    min: 0,
    max: 1,
    step: 0.1,
    default: 0.5,
    mod: { source: 'bass', amount: 0.3 },
  },
  spin: { kind: 'rate', label: 'Spin', min: -1, max: 1, default: 0.2 },
  count: {
    kind: 'number',
    label: 'Count',
    min: 1,
    max: 64,
    default: 8,
    rebuild: true,
    mod: { source: 'kick', amount: 0.5 },
  },
  mode: {
    kind: 'select',
    label: 'Mode',
    options: [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ],
    default: 'b',
  },
  glow: { kind: 'toggle', label: 'Glow', default: true },
});

const DEFAULTS = defaultValues(SCHEMA);

describe('sanitizeValues', () => {
  it('keeps valid values', () => {
    const valid = { size: 0.25, spin: -0.5, count: 12, mode: 'a', glow: false };
    expect(sanitizeValues(SCHEMA, valid)).toEqual(valid);
  });

  it('falls back to defaults for non-objects', () => {
    for (const raw of [undefined, null, 42, 'size', true, []]) {
      expect(sanitizeValues(SCHEMA, raw)).toEqual(DEFAULTS);
    }
  });

  it('replaces wrong types with defaults', () => {
    const wrong = { size: '0.7', spin: null, count: true, mode: 1, glow: 'false' };
    expect(sanitizeValues(SCHEMA, wrong)).toEqual(DEFAULTS);
  });

  it('replaces NaN and ±Infinity with defaults', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(sanitizeValues(SCHEMA, { size: bad, spin: bad, count: bad })).toEqual(DEFAULTS);
    }
  });

  it('clamps out-of-range numbers and rates without snapping to step', () => {
    expect(sanitizeValues(SCHEMA, { size: 7, spin: -3, count: 0 })).toMatchObject({
      size: 1,
      spin: -1,
      count: 1,
    });
    expect(sanitizeValues(SCHEMA, { size: 0.123 }).size).toBe(0.123);
  });

  it('rejects select values outside the options', () => {
    expect(sanitizeValues(SCHEMA, { mode: 'z' }).mode).toBe('b');
  });

  it('drops unknown keys and fills missing ones', () => {
    expect(sanitizeValues(SCHEMA, { size: 0.9, legacy: 3 })).toEqual({ ...DEFAULTS, size: 0.9 });
  });
});

describe('sanitizeState', () => {
  it('turns garbage into the default state', () => {
    for (const raw of [undefined, null, 'state', { values: 3, mods: [] }]) {
      expect(sanitizeState(SCHEMA, raw)).toEqual(defaultState(SCHEMA));
    }
  });

  it('sanitizes values like sanitizeValues', () => {
    const values = { size: 2, mode: 'nope', extra: 1 };
    expect(sanitizeState(SCHEMA, { values }).values).toEqual(sanitizeValues(SCHEMA, values));
  });

  it('keeps valid mods, including an explicit none', () => {
    const mods = {
      size: { source: 'none', amount: 0 },
      spin: { source: 'beatPhase', amount: -0.4 },
    };
    expect(sanitizeState(SCHEMA, { mods }).mods).toEqual(mods);
  });

  it("turns an unknown source into 'none'", () => {
    const mods = { size: { source: 'subwoofer', amount: 0.5 } };
    expect(sanitizeState(SCHEMA, { mods }).mods.size).toEqual({ source: 'none', amount: 0.5 });
  });

  it('clamps amounts to [-1, 1] and zeroes non-finite ones', () => {
    const mods = {
      size: { source: 'bass', amount: 4 },
      spin: { source: 'mid', amount: Number.NaN },
    };
    expect(sanitizeState(SCHEMA, { mods }).mods).toEqual({
      size: { source: 'bass', amount: 1 },
      spin: { source: 'mid', amount: 0 },
    });
    const negative = { size: { source: 'bass', amount: -3 } };
    expect(sanitizeState(SCHEMA, { mods: negative }).mods.size).toEqual({
      source: 'bass',
      amount: -1,
    });
  });

  it('falls back to the default mod when missing or malformed', () => {
    expect(sanitizeState(SCHEMA, { mods: {} }).mods).toEqual({
      size: { source: 'bass', amount: 0.3 },
    });
    for (const bad of ['bass', null, { amount: 0.5 }, { source: 2, amount: 0.5 }]) {
      expect(sanitizeState(SCHEMA, { mods: { size: bad, spin: bad } }).mods).toEqual({
        size: { source: 'bass', amount: 0.3 },
      });
    }
  });

  it('drops mods on structural and discrete params', () => {
    const mod = { source: 'bass', amount: 0.5 };
    const raw = { mods: { count: mod, mode: mod, glow: mod, ghost: mod } };
    expect(sanitizeState(SCHEMA, raw).mods).toEqual({ size: { source: 'bass', amount: 0.3 } });
  });
});
