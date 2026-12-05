// Curated palettes (stops dark → bright). Phase 5 completes the set of ten.
import type { Palette } from './types.ts';

/** Every palette (curated, custom, cover) has 3 to 7 stops. */
export const MIN_PALETTE_STOPS = 3;
export const MAX_PALETTE_STOPS = 7;

export const PALETTES: readonly Palette[] = [
  {
    id: 'neon-night',
    name: 'Neon Night',
    stops: ['#0b0630', '#3a0ca3', '#7209b7', '#f72585', '#ffd6f0'],
    background: '#05030f',
    accent: '#f72585',
  },
  {
    id: 'ice',
    name: 'Ice',
    stops: ['#03121f', '#0b3d5c', '#1f7fb3', '#5fd4f0', '#e6fbff'],
    background: '#02070d',
    accent: '#5fd4f0',
  },
  {
    id: 'aurora',
    name: 'Aurora',
    stops: ['#020b12', '#0b3b3a', '#1fa37a', '#7cf2b4', '#e8ffd6'],
    background: '#010608',
    accent: '#3ef0a8',
  },
];

export const DEFAULT_PALETTE_ID = 'neon-night';

const BY_ID: ReadonlyMap<string, Palette> = new Map(PALETTES.map((p) => [p.id, p]));

export function getPalette(id: string): Palette | undefined {
  return BY_ID.get(id);
}
