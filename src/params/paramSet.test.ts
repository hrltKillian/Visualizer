import { describe, expect, it } from 'vitest';
import { FEATURE_IDS, type FeatureId } from '../features/sources.ts';
import { createParamSet } from './paramSet.ts';
import { defaultValues, defineSchema } from './schema.ts';
import type {
  Modulation,
  ModulationContext,
  ModulationSignals,
  ParamState,
  ParamValue,
} from './types.ts';

const SCHEMA = defineSchema({
  size: {
    kind: 'number',
    label: 'Size',
    min: 0,
    max: 1,
    default: 0.5,
    mod: { source: 'bass', amount: 0.5 },
  },
  spin: { kind: 'rate', label: 'Spin', min: -2, max: 2, default: 1 },
  mode: {
    kind: 'select',
    label: 'Mode',
    options: [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
      { value: 'c', label: 'C' },
    ],
    default: 'b',
  },
  glow: { kind: 'toggle', label: 'Glow', default: true },
  count: { kind: 'number', label: 'Count', min: 1, max: 64, default: 8, rebuild: true },
});

const CTX: ModulationContext = { reactivity: 1, reducedMotion: false };

/** Every source at the same level, in both views. */
function signals(level: number): ModulationSignals {
  const all = Object.fromEntries(FEATURE_IDS.map((id) => [id, level])) as Record<FeatureId, number>;
  return { values: all, safe: all };
}

function state(
  values: Record<string, ParamValue>,
  mods: Record<string, Modulation> = {},
): ParamState {
  return { values: { ...defaultValues(SCHEMA), ...values }, mods };
}

describe('createParamSet', () => {
  it('starts from the schema defaults and their curated mods', () => {
    const set = createParamSet(SCHEMA);
    set.evaluate(signals(0.5), 0, 1, CTX);
    // size: 0.5 + 0.5 · 1 · 0.5 (default bass mod)
    expect(set.get('size')).toBeCloseTo(0.75);
    expect(set.get('spin')).toBe(0);
    expect(set.get('mode')).toBe(1);
    expect(set.get('glow')).toBe(1);
    expect(set.get('count')).toBe(8);
  });

  it('returns 0 for unknown keys', () => {
    const set = createParamSet(SCHEMA);
    set.evaluate(signals(1), 0.1, 1, CTX);
    expect(set.get('nope')).toBe(0);
  });

  it('modulates numbers from the stored state', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ size: 0.2 }, { size: { source: 'kick', amount: -0.25 } }));
    set.evaluate(signals(0.4), 0, 1, CTX);
    expect(set.get('size')).toBeCloseTo(0.1);
  });

  it('integrates rates as phase += v·dt·speed, frozen when dt is 0', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ spin: 1 }));
    for (let i = 0; i < 3; i++) set.evaluate(signals(0), 0.1, 2, CTX);
    expect(set.get('spin')).toBeCloseTo(0.6);
    set.evaluate(signals(0), 0, 2, CTX);
    set.evaluate(signals(0), 0, 2, CTX);
    expect(set.get('spin')).toBeCloseTo(0.6);
    set.evaluate(signals(0), 0.1, 0, CTX);
    expect(set.get('spin')).toBeCloseTo(0.6);
  });

  it('integrates the modulated rate', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ spin: 1 }, { spin: { source: 'bass', amount: 0.25 } }));
    // v = 1 + 0.25 · 4 · 0.5 = 1.5, twice over 0.5 s
    set.evaluate(signals(0.5), 0.5, 1, CTX);
    set.evaluate(signals(0.5), 0.5, 1, CTX);
    expect(set.get('spin')).toBeCloseTo(1.5);
  });

  it('maps selects to their option index, unknown values to 0', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ mode: 'c' }));
    set.evaluate(signals(0), 0, 1, CTX);
    expect(set.get('mode')).toBe(2);
    set.setState(state({ mode: 'zzz' }));
    set.evaluate(signals(0), 0, 1, CTX);
    expect(set.get('mode')).toBe(0);
  });

  it('maps toggles to 1/0', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ glow: false }));
    set.evaluate(signals(0), 0, 1, CTX);
    expect(set.get('glow')).toBe(0);
  });

  it('passes structural numbers through unmodulated', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ count: 12 }, { count: { source: 'bass', amount: 1 } }));
    set.evaluate(signals(1), 0.1, 1, CTX);
    expect(set.get('count')).toBe(12);
  });

  it('reset() rewinds rate phases to 0', () => {
    const set = createParamSet(SCHEMA);
    set.setState(state({ spin: 1 }));
    set.evaluate(signals(0), 0.5, 1, CTX);
    set.reset();
    expect(set.get('spin')).toBe(0);
    set.evaluate(signals(0), 0.25, 1, CTX);
    expect(set.get('spin')).toBeCloseTo(0.25);
  });
});
