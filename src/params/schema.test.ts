import { describe, expect, it } from 'vitest';
import {
  defaultState,
  defaultValues,
  defineSchema,
  isModulatable,
  structuralKey,
  uniformKeys,
} from './schema.ts';

const SCHEMA = defineSchema({
  size: {
    kind: 'number',
    label: 'Size',
    min: 0,
    max: 1,
    default: 0.5,
    mod: { source: 'bass', amount: 0.3 },
  },
  count: {
    kind: 'number',
    label: 'Count',
    min: 1,
    max: 64,
    default: 8,
    rebuild: true,
    mod: { source: 'kick', amount: 0.5 },
  },
  spin: { kind: 'rate', label: 'Spin', min: -1, max: 1, default: 0.2 },
  shape: {
    kind: 'select',
    label: 'Shape',
    options: [
      { value: 'ring', label: 'Ring' },
      { value: 'grid', label: 'Grid' },
    ],
    default: 'ring',
    rebuild: true,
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

describe('isModulatable', () => {
  it('accepts numbers and rates, never structural or discrete params', () => {
    expect(isModulatable(SCHEMA.size)).toBe(true);
    expect(isModulatable(SCHEMA.spin)).toBe(true);
    expect(isModulatable(SCHEMA.count)).toBe(false);
    expect(isModulatable(SCHEMA.shape)).toBe(false);
    expect(isModulatable(SCHEMA.mode)).toBe(false);
    expect(isModulatable(SCHEMA.glow)).toBe(false);
  });
});

describe('defaultValues', () => {
  it('maps every param to its default', () => {
    expect(defaultValues(SCHEMA)).toEqual({
      size: 0.5,
      count: 8,
      spin: 0.2,
      shape: 'ring',
      mode: 'b',
      glow: true,
    });
  });
});

describe('defaultState', () => {
  it('keeps curated mods of modulatable params only', () => {
    const state = defaultState(SCHEMA);
    expect(state.values).toEqual(defaultValues(SCHEMA));
    expect(state.mods).toEqual({ size: { source: 'bass', amount: 0.3 } });
  });

  it('copies mods so a state never aliases the schema', () => {
    const state = defaultState(SCHEMA);
    expect(state.mods.size).not.toBe(SCHEMA.size.mod);
  });
});

describe('structuralKey', () => {
  const base = defaultValues(SCHEMA);

  it('ignores non-structural values', () => {
    const tweaked = { ...base, size: 0.9, spin: -1, mode: 'a', glow: false };
    expect(structuralKey(SCHEMA, tweaked)).toBe(structuralKey(SCHEMA, base));
  });

  it('changes with any structural value', () => {
    expect(structuralKey(SCHEMA, { ...base, count: 9 })).not.toBe(structuralKey(SCHEMA, base));
    expect(structuralKey(SCHEMA, { ...base, shape: 'grid' })).not.toBe(structuralKey(SCHEMA, base));
  });

  it('does not depend on the key order of the values', () => {
    const reordered = { shape: 'ring', glow: true, mode: 'b', spin: 0.2, count: 8, size: 0.5 };
    expect(structuralKey(SCHEMA, reordered)).toBe(structuralKey(SCHEMA, base));
  });
});

describe('uniformKeys', () => {
  it('lists non-structural params in declaration order', () => {
    expect(uniformKeys(SCHEMA)).toEqual(['size', 'spin', 'mode', 'glow']);
  });
});
