import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce } from './debounce.ts';

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces a burst into one trailing call with the latest arguments', () => {
    const fn = vi.fn<(value: number) => void>();
    const save = debounce(fn, 500);

    save(1);
    vi.advanceTimersByTime(300);
    save(2);
    vi.advanceTimersByTime(300);
    save(3);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(499);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(3);
  });

  it('flush runs the pending call immediately, once', () => {
    const fn = vi.fn<(a: string, b: number) => void>();
    const save = debounce(fn, 500);

    save('x', 1);
    save.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('x', 1);

    vi.advanceTimersByTime(1000);
    save.flush();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('flush does nothing when no call is pending', () => {
    const fn = vi.fn();
    debounce(fn, 500).flush();
    expect(fn).not.toHaveBeenCalled();
  });

  it('cancel drops the pending call', () => {
    const fn = vi.fn();
    const save = debounce(fn, 500);

    save();
    save.cancel();
    vi.advanceTimersByTime(1000);
    save.flush();
    expect(fn).not.toHaveBeenCalled();

    save();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
