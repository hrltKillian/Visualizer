// Resolves the reduced-motion setting ('system' follows prefers-reduced-motion live) and reflects
// the result on the root element, so the UI's CSS and the visuals obey the same answer.
import type { Settings } from '../app/settings.ts';

/** Present on the root while motion is reduced: the CSS contract (`:root[data-reduced-motion]`). */
export const REDUCED_MOTION_ATTRIBUTE = 'data-reduced-motion';

export interface ReducedMotionDeps {
  setting(): Settings['reducedMotion'];
  /** Calls `cb` after every change of the setting; returns the unsubscribe function. */
  onSettingChange(cb: () => void): () => void;
  /** Carries REDUCED_MOTION_ATTRIBUTE (document.documentElement). */
  root: Pick<Element, 'toggleAttribute' | 'removeAttribute'>;
}

export interface ReducedMotion {
  /** Read every frame: a cached boolean, no media query evaluation. */
  get(): boolean;
  dispose(): void;
}

export function createReducedMotion({
  setting,
  onSettingChange,
  root,
}: ReducedMotionDeps): ReducedMotion {
  const query = matchMedia('(prefers-reduced-motion: reduce)');
  let system = query.matches;
  const get = (): boolean => {
    const mode = setting();
    return mode === 'system' ? system : mode === 'on';
  };
  const reflect = (): void => {
    root.toggleAttribute(REDUCED_MOTION_ATTRIBUTE, get());
  };
  const onSystemChange = (event: MediaQueryListEvent): void => {
    system = event.matches;
    reflect();
  };
  query.addEventListener('change', onSystemChange);
  const unsubscribe = onSettingChange(reflect);
  reflect();
  return {
    get,
    dispose() {
      query.removeEventListener('change', onSystemChange);
      unsubscribe();
      root.removeAttribute(REDUCED_MOTION_ATTRIBUTE);
    },
  };
}
