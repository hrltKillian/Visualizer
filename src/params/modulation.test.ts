import { describe, expect, it } from 'vitest';
import { FEATURE_IDS, type FeatureId } from '../features/sources.ts';
import { modulate } from './modulation.ts';
import type { ModulationContext, ModulationSignals, NumberParam, RateParam } from './types.ts';

type Signals = Partial<Record<FeatureId, number>>;

function signals(values: Signals, safe: Signals = {}): ModulationSignals {
  const zeros = Object.fromEntries(FEATURE_IDS.map((id) => [id, 0])) as Record<FeatureId, number>;
  return { values: { ...zeros, ...values }, safe: { ...zeros, ...safe } };
}

const CTX: ModulationContext = { reactivity: 1, reducedMotion: false };
const SIZE: NumberParam = { kind: 'number', label: 'Size', min: 0, max: 2, default: 1 };
const BASS = { source: 'bass', amount: 0.5 } as const;

describe('modulate', () => {
  it('applies base + amount·(max−min)·signal·k', () => {
    // 0.5 + 0.5 · 2 · 0.8 · 1
    expect(modulate(SIZE, 0.5, BASS, signals({ bass: 0.8 }), CTX)).toBeCloseTo(1.3);
  });

  it('clamps to [min, max]', () => {
    const full = { source: 'bass', amount: 1 } as const;
    expect(modulate(SIZE, 1.5, full, signals({ bass: 1 }), CTX)).toBe(2);
    expect(modulate(SIZE, 0.5, { ...full, amount: -1 }, signals({ bass: 1 }), CTX)).toBe(0);
  });

  it('inverts with a negative amount', () => {
    const inverted = { source: 'bass', amount: -0.25 } as const;
    expect(modulate(SIZE, 1, inverted, signals({ bass: 1 }), CTX)).toBeCloseTo(0.5);
  });

  it('returns the clamped base without a source', () => {
    const loud = signals({ bass: 1 });
    expect(modulate(SIZE, 1, undefined, loud, CTX)).toBe(1);
    expect(modulate(SIZE, 1, { source: 'none', amount: 1 }, loud, CTX)).toBe(1);
    expect(modulate(SIZE, 5, undefined, loud, CTX)).toBe(2);
    expect(modulate(SIZE, -5, { source: 'none', amount: 1 }, loud, CTX)).toBe(0);
  });

  it("reads the flash-safe view for 'lum' params, the raw view otherwise", () => {
    const lum: NumberParam = { ...SIZE, safety: 'lum' };
    const kick = { source: 'kick', amount: 0.5 } as const;
    const frame = signals({ kick: 1 }, { kick: 0.25 });
    expect(modulate(lum, 0, kick, frame, CTX)).toBeCloseTo(0.25);
    expect(modulate(SIZE, 0, kick, frame, CTX)).toBeCloseTo(1);
  });

  it("zeroes 'motion' params only under reduced motion", () => {
    const motion: NumberParam = { ...SIZE, safety: 'motion' };
    const frame = signals({ bass: 1 });
    const reduced = { ...CTX, reducedMotion: true };
    expect(modulate(motion, 0.5, BASS, frame, reduced)).toBe(0.5);
    expect(modulate(motion, 0.5, BASS, frame, CTX)).toBeCloseTo(1.5);
    expect(modulate(SIZE, 0.5, BASS, frame, reduced)).toBeCloseTo(1.5);
  });

  it('scales the offset with reactivity', () => {
    const frame = signals({ bass: 0.5 });
    expect(modulate(SIZE, 0.5, BASS, frame, { ...CTX, reactivity: 2 })).toBeCloseTo(1.5);
    expect(modulate(SIZE, 0.5, BASS, frame, { ...CTX, reactivity: 0 })).toBe(0.5);
  });

  it('modulates rates over their own range', () => {
    const spin: RateParam = { kind: 'rate', label: 'Spin', min: -1, max: 1, default: 0 };
    // 0.2 + 0.5 · 2 · 0.5
    expect(modulate(spin, 0.2, BASS, signals({ bass: 0.5 }), CTX)).toBeCloseTo(0.7);
  });
});
