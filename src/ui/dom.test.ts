import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../core/store.ts';
import { attributeValue, formatTime, showsPlayerChrome, unmounter, watch } from './dom.ts';

describe('formatTime', () => {
  it('reads m:ss under an hour, with floored seconds', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(5.9)).toBe('0:05');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(599.99)).toBe('9:59');
    expect(formatTime(3599)).toBe('59:59');
  });

  it('reads h:mm:ss from one hour', () => {
    expect(formatTime(3600)).toBe('1:00:00');
    expect(formatTime(3725)).toBe('1:02:05');
  });

  it('reads 0:00 for negative and non-finite times', () => {
    expect(formatTime(-3)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});

describe('attributeValue', () => {
  it('stringifies values, sets booleans as present/absent', () => {
    expect(attributeValue('Seek')).toBe('Seek');
    expect(attributeValue(0)).toBe('0');
    expect(attributeValue(true)).toBe('');
    expect(attributeValue(false)).toBeNull();
    expect(attributeValue(null)).toBeNull();
    expect(attributeValue(undefined)).toBeNull();
  });
});

describe('showsPlayerChrome', () => {
  const ui = { drawer: false, panel: false, help: false, hidden: false };

  it('shows while a track is ready and the UI is not hidden', () => {
    expect(showsPlayerChrome({ status: 'ready', ui })).toBe(true);
    expect(showsPlayerChrome({ status: 'ready', ui: { ...ui, hidden: true } })).toBe(false);
    for (const status of ['idle', 'loading', 'error'] as const) {
      expect(showsPlayerChrome({ status, ui })).toBe(false);
    }
  });
});

describe('watch', () => {
  it('renders the slice at once, then on each change only', () => {
    const store = createStore({ a: 1, b: 1 });
    const render = vi.fn();
    const unsubscribe = watch(store, (state) => state.a, render);
    expect(render).toHaveBeenCalledWith(1);
    store.set({ b: 2 });
    expect(render).toHaveBeenCalledTimes(1);
    store.set({ a: 3 });
    expect(render).toHaveBeenLastCalledWith(3);
    unsubscribe();
    store.set({ a: 4 });
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('unmounter', () => {
  it('runs the cleanups before removing the nodes', () => {
    const order: string[] = [];
    const node = { remove: () => order.push('remove') } as unknown as Element;
    unmounter([() => order.push('a'), () => order.push('b')], node)();
    expect(order).toEqual(['a', 'b', 'remove']);
  });
});
