// Every variant implementation by id (the three side of the pure catalog). main.ts hands
// getLayerImpl to the engine, which never imports the layers itself.
import { AURORA } from './background/aurora.ts';
import { KICK_BURSTS } from './particles/kickBursts.ts';
import { RADIAL_BARS } from './spectrum/radialBars.ts';
import { RING_WAVE } from './spectrum/ringWave.ts';
import type { LayerImpl, VariantId } from './types.ts';

/** Same ids and the same meta objects as LAYER_CATALOG (checked by tests/architecture.test.ts). */
export const LAYER_REGISTRY: ReadonlyMap<VariantId, LayerImpl> = new Map(
  [AURORA, RADIAL_BARS, RING_WAVE, KICK_BURSTS].map((impl) => [impl.meta.id, impl]),
);

export function getLayerImpl(id: VariantId): LayerImpl | undefined {
  return LAYER_REGISTRY.get(id);
}
