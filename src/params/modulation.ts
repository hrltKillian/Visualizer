// The ONE modulation formula: v = clamp(base + amount·(max−min)·signal·k, min, max).
import { clamp } from '../core/math.ts';
import type {
  ModulatableParam,
  Modulation,
  ModulationContext,
  ModulationSignals,
} from './types.ts';

/** Runs every frame for every param: allocation-free. */
export function modulate(
  def: ModulatableParam,
  base: number,
  mod: Modulation | undefined,
  signals: ModulationSignals,
  ctx: ModulationContext,
): number {
  if (mod === undefined || mod.source === 'none') return clamp(base, def.min, def.max);
  // Large-area brightness reads the flash-safe view (photosensitivity).
  const view = def.kind === 'number' && def.safety === 'lum' ? signals.safe : signals.values;
  const frozen = def.kind === 'number' && def.safety === 'motion' && ctx.reducedMotion;
  const k = frozen ? 0 : ctx.reactivity;
  return clamp(base + mod.amount * (def.max - def.min) * view[mod.source] * k, def.min, def.max);
}
