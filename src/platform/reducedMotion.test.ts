import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../app/settings.ts';
import { createReducedMotion, REDUCED_MOTION_ATTRIBUTE } from './reducedMotion.ts';

/** prefers-reduced-motion, driven by the test. */
function fakeQuery(matches: boolean) {
  let listener: ((event: MediaQueryListEvent) => void) | null = null;
  const query = {
    matches,
    addEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) => {
      listener = cb;
    },
    removeEventListener: () => {
      listener = null;
    },
  };
  vi.stubGlobal('matchMedia', () => query);
  return {
    change(next: boolean) {
      listener?.({ matches: next } as MediaQueryListEvent);
    },
  };
}

function setup(system: boolean, initial: Settings['reducedMotion']) {
  const query = fakeQuery(system);
  let mode = initial;
  let notify: () => void = () => undefined;
  const attributes = new Set<string>();
  const root = {
    toggleAttribute: (name: string, force?: boolean) => {
      if (force) attributes.add(name);
      else attributes.delete(name);
      return Boolean(force);
    },
    removeAttribute: (name: string) => {
      attributes.delete(name);
    },
  };
  const reducedMotion = createReducedMotion({
    setting: () => mode,
    onSettingChange: (cb) => {
      notify = cb;
      return () => {
        notify = () => undefined;
      };
    },
    root,
  });
  return {
    reducedMotion,
    query,
    reduced: () => attributes.has(REDUCED_MOTION_ATTRIBUTE),
    setMode(next: Settings['reducedMotion']) {
      mode = next;
      notify();
    },
  };
}

describe('createReducedMotion', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reflects the resolved value on the root at once', () => {
    expect(setup(true, 'system').reduced()).toBe(true);
    expect(setup(false, 'system').reduced()).toBe(false);
    expect(setup(false, 'on').reduced()).toBe(true);
    expect(setup(true, 'off').reduced()).toBe(false);
  });

  it('follows the setting live', () => {
    const t = setup(false, 'system');
    t.setMode('on');
    expect(t.reduced()).toBe(true);
    expect(t.reducedMotion.get()).toBe(true);
    t.setMode('off');
    expect(t.reduced()).toBe(false);
  });

  it("follows the system preference live while the setting is 'system'", () => {
    const t = setup(false, 'system');
    t.query.change(true);
    expect(t.reduced()).toBe(true);
    expect(t.reducedMotion.get()).toBe(true);
    t.setMode('off');
    t.query.change(true);
    expect(t.reduced()).toBe(false);
  });

  it('removes the attribute and stops following on dispose', () => {
    const t = setup(true, 'system');
    t.reducedMotion.dispose();
    expect(t.reduced()).toBe(false);
    t.setMode('on');
    expect(t.reduced()).toBe(false);
  });
});
