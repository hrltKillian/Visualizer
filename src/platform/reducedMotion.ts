// Resolves the reduced-motion setting: 'system' follows prefers-reduced-motion live.
import type { Settings } from '../app/settings.ts';

export interface ReducedMotion {
  /** Read every frame: a cached boolean, no media query evaluation. */
  get(): boolean;
  dispose(): void;
}

export function createReducedMotion(setting: () => Settings['reducedMotion']): ReducedMotion {
  const query = matchMedia('(prefers-reduced-motion: reduce)');
  let system = query.matches;
  const onChange = (event: MediaQueryListEvent): void => {
    system = event.matches;
  };
  query.addEventListener('change', onChange);
  return {
    get() {
      const mode = setting();
      return mode === 'system' ? system : mode === 'on';
    },
    dispose() {
      query.removeEventListener('change', onChange);
    },
  };
}
