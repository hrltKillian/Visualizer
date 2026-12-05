// Live values of one schema instance: modulation and rate integration, once per frame.
import { modulate } from './modulation.ts';
import { defaultState, isModulatable } from './schema.ts';
import type {
  ModulationContext,
  ModulationSignals,
  ParamDef,
  ParamSchema,
  ParamSet,
  ParamState,
  ParamValue,
  SelectParam,
} from './types.ts';

interface Slot {
  key: string;
  def: ParamDef;
  /** Last evaluated number; for a rate it is the integrated phase. */
  out: number;
}

export function createParamSet(schema: ParamSchema): ParamSet {
  const slots: Slot[] = Object.entries(schema).map(([key, def]) => ({ key, def, out: 0 }));
  const byKey = new Map(slots.map((slot) => [slot.key, slot]));
  let state = defaultState(schema);

  return {
    setState(next) {
      state = next;
    },
    evaluate(signals, dt, speed, ctx) {
      const step = dt * speed;
      // Indexed loop: for-of allocates an iterator until the JIT optimises it away.
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i] as Slot;
        slot.out = evaluateSlot(slot, state, signals, step, ctx);
      }
    },
    get(key) {
      return byKey.get(key)?.out ?? 0;
    },
    reset() {
      for (const slot of slots) if (slot.def.kind === 'rate') slot.out = 0;
    },
  };
}

function evaluateSlot(
  slot: Slot,
  state: ParamState,
  signals: ModulationSignals,
  step: number,
  ctx: ModulationContext,
): number {
  const { key, def } = slot;
  const value = state.values[key];
  if (def.kind === 'toggle') return value === true ? 1 : 0;
  if (def.kind === 'select') return optionIndex(def, value);
  const base = typeof value === 'number' ? value : def.default;
  // Structural numbers pass through raw: they are never modulated.
  if (!isModulatable(def)) return base;
  const v = modulate(def, base, state.mods[key], signals, ctx);
  // A rate is a speed: the output is its phase, frozen when step is 0 (paused).
  return def.kind === 'rate' ? slot.out + v * step : v;
}

function optionIndex(def: SelectParam, value: ParamValue | undefined): number {
  for (let i = 0; i < def.options.length; i++) {
    if (def.options[i]?.value === value) return i;
  }
  return 0;
}
