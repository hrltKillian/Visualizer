import { describe, expect, it, vi } from 'vitest';
import { createStorage, type StorageBackend } from './storage.ts';

function memoryBackend(): StorageBackend & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

function throwingBackend(): StorageBackend {
  const fail = (): never => {
    throw new DOMException('quota', 'QuotaExceededError');
  };
  return { getItem: fail, setItem: fail, removeItem: fail };
}

const asNumber = (raw: unknown): number => {
  if (typeof raw !== 'number') throw new TypeError('not a number');
  return raw;
};

describe('createStorage', () => {
  it('round-trips JSON under the namespace', () => {
    const backend = memoryBackend();
    const storage = createStorage({ backend, namespace: 'viz:v1', onError: vi.fn() });

    expect(storage.write('settings', { volume: 0.5, name: 'ünï' })).toBe(true);
    expect(backend.items.get('viz:v1:settings')).toBe('{"volume":0.5,"name":"ünï"}');
    expect(storage.read('settings', (raw) => raw)).toEqual({ volume: 0.5, name: 'ünï' });

    storage.remove('settings');
    expect(backend.items.size).toBe(0);
  });

  it('returns null for missing keys, corrupt JSON and values the parser rejects', () => {
    const backend = memoryBackend();
    const storage = createStorage({ backend, namespace: 'ns', onError: vi.fn() });
    backend.items.set('ns:corrupt', '{not json');
    backend.items.set('ns:text', '"hello"');
    backend.items.set('ns:count', '3');

    expect(storage.read('missing', asNumber)).toBeNull();
    expect(storage.read('corrupt', asNumber)).toBeNull();
    expect(storage.read('text', asNumber)).toBeNull();
    expect(storage.read('count', asNumber)).toBe(3);
  });

  it('never throws on a failing backend and reports STORAGE_FULL once', () => {
    const onError = vi.fn();
    const storage = createStorage({ backend: throwingBackend(), namespace: 'ns', onError });

    expect(storage.write('a', 1)).toBe(false);
    expect(storage.write('b', 2)).toBe(false);
    expect(storage.read('a', asNumber)).toBeNull();
    expect(() => storage.remove('a')).not.toThrow();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('STORAGE_FULL');
  });

  it('reports values that cannot be serialized as a failed write', () => {
    const onError = vi.fn();
    const storage = createStorage({ backend: memoryBackend(), namespace: 'ns', onError });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    expect(storage.write('cyclic', cyclic)).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('works as a no-op without a backend, reporting once on the first write', () => {
    const onError = vi.fn();
    const storage = createStorage({ backend: null, namespace: 'ns', onError });

    expect(storage.read('a', asNumber)).toBeNull();
    storage.remove('a');
    expect(onError).not.toHaveBeenCalled();

    expect(storage.write('a', 1)).toBe(false);
    expect(storage.write('a', 2)).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('STORAGE_FULL');
  });
});
