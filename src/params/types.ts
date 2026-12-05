// The ONE schema machinery: layers, post, palette and settings all declare params this way.

import type { SourceId } from '../features/sources.ts';
import type { FeatureFrame } from '../features/types.ts';

/** 'lum': large-area brightness, reads the flash-safe view. 'motion': zeroed under reduced motion. */
export type ParamSafety = 'lum' | 'motion';

interface ParamBase {
  label: string;
  /** Hidden from compact (simple) views; simple = !advanced. */
  advanced?: boolean;
  hint?: string;
}

export interface Modulation {
  source: SourceId;
  /** -1..1, fraction of (max - min). Negative inverts. */
  amount: number;
}

export interface NumberParam extends ParamBase {
  kind: 'number';
  min: number;
  max: number;
  step?: number;
  default: number;
  /** Curated default modulation. */
  mod?: Modulation;
  safety?: ParamSafety;
  /** Structural (counts, segments): no uniform, no modulation; a change rebuilds the layer. */
  rebuild?: boolean;
}

/** A speed: the ParamSet integrates phase += value·dt·speed, and the uniform receives the phase. */
export interface RateParam extends ParamBase {
  kind: 'rate';
  min: number;
  max: number;
  default: number;
  mod?: Modulation;
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectParam extends ParamBase {
  kind: 'select';
  options: readonly SelectOption[];
  default: string;
  rebuild?: boolean;
  /** Options are TriggerIds: how event-driven layers stay remappable. */
  trigger?: true;
  /** For triggers: read the flash-kept events. */
  safety?: 'lum';
}

export interface ToggleParam extends ParamBase {
  kind: 'toggle';
  default: boolean;
}

export type ParamDef = NumberParam | RateParam | SelectParam | ToggleParam;
export type ModulatableParam = NumberParam | RateParam;
export type ParamSchema = Readonly<Record<string, ParamDef>>;
export type ParamValue = number | string | boolean;

export interface ParamState {
  values: Record<string, ParamValue>;
  mods: Record<string, Modulation>;
}

export interface ModulationContext {
  /** settings.reactivity × profile.reactivity */
  reactivity: number;
  reducedMotion: boolean;
}

/** The two signal views modulation may read. */
export type ModulationSignals = Readonly<Pick<FeatureFrame, 'values' | 'safe'>>;

/** Live values of one schema instance (a layer, the post chain, the palette). */
export interface ParamSet {
  setState(state: ParamState): void;
  /** dt is the MOTION dt (0 while paused); speed = settings.speed. */
  evaluate(signals: ModulationSignals, dt: number, speed: number, ctx: ModulationContext): void;
  /** number → value · rate → integrated phase · select → option index · toggle → 0/1 */
  get(key: string): number;
  /** Rate phases → 0. */
  reset(): void;
}

/** Plain values of a schema, typed from an `as const` schema literal (wide schemas stay generic). */
export type ValuesOf<S extends ParamSchema> = string extends keyof S
  ? Record<string, ParamValue>
  : {
      -readonly [K in keyof S]: S[K] extends { kind: 'toggle' }
        ? boolean
        : S[K] extends { kind: 'select'; options: readonly (infer O)[] }
          ? O extends { value: infer V }
            ? V
            : string
          : number;
    };
