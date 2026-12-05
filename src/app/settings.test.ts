import { describe, expect, expectTypeOf, it } from 'vitest';
import { AV_OFFSET_MS } from '../../shared/limits.ts';
import type { QualityLevel } from '../engine/types.ts';
import type { ProfileId } from '../features/types.ts';
import { sanitizeValues } from '../params/sanitize.ts';
import { defaultValues } from '../params/schema.ts';
import { SETTINGS_SCHEMA, type Settings } from './settings.ts';

describe('SETTINGS_SCHEMA', () => {
  const defaults = defaultValues(SETTINGS_SCHEMA);

  it('sanitizes an empty object to the defaults', () => {
    expect(sanitizeValues(SETTINGS_SCHEMA, {})).toEqual(defaults);
  });

  it('sanitizes garbage to the defaults', () => {
    const garbage = {
      profile: 'metal',
      intensity: 'loud',
      reactivity: Number.NaN,
      speed: null,
      quality: 3,
      fpsCap: 60,
      volume: Number.POSITIVE_INFINITY,
      avOffsetMs: '10',
      reducedMotion: true,
      debug: 'yes',
      unknown: 1,
    };
    expect(sanitizeValues(SETTINGS_SCHEMA, garbage)).toEqual(defaults);
    expect(sanitizeValues(SETTINGS_SCHEMA, 'garbage')).toEqual(defaults);
  });

  it('clamps avOffsetMs to ±AV_OFFSET_MS', () => {
    expect(sanitizeValues(SETTINGS_SCHEMA, { avOffsetMs: 1e6 }).avOffsetMs).toBe(AV_OFFSET_MS);
    expect(sanitizeValues(SETTINGS_SCHEMA, { avOffsetMs: -1e6 }).avOffsetMs).toBe(-AV_OFFSET_MS);
  });

  it('derives precise Settings types from the schema', () => {
    expectTypeOf<Settings['profile']>().toEqualTypeOf<ProfileId>();
    expectTypeOf<Settings['quality']>().toEqualTypeOf<QualityLevel>();
    expectTypeOf<Settings['fpsCap']>().toEqualTypeOf<'60' | 'display'>();
    expectTypeOf<Settings['reducedMotion']>().toEqualTypeOf<'system' | 'on' | 'off'>();
    expectTypeOf<Settings['debug']>().toEqualTypeOf<boolean>();
    expectTypeOf<Settings['intensity']>().toEqualTypeOf<number>();
  });

  it('returns Settings directly from the schema helpers (no cast at call sites)', () => {
    expectTypeOf(sanitizeValues(SETTINGS_SCHEMA, {})).toEqualTypeOf<Settings>();
    expectTypeOf(defaultValues(SETTINGS_SCHEMA)).toEqualTypeOf<Settings>();
  });
});
