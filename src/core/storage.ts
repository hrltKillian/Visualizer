// JSON persistence over localStorage that never throws: the app keeps running from memory.

export type StorageBackend = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface StorageOptions {
  /** `null` when localStorage is unavailable (private mode, blocked cookies). */
  backend: StorageBackend | null;
  /** Key prefix, e.g. `viz:v1` gives `viz:v1:settings`. */
  namespace: string;
  /** Called once per storage instance, on the first failed write. */
  onError(code: 'STORAGE_FULL'): void;
}

export interface KeyValueStorage {
  /** `parse` validates the decoded JSON; it may throw to reject it. Missing or invalid → null. */
  read<T>(key: string, parse: (raw: unknown) => T): T | null;
  /** False when the value could not be persisted (quota, no backend, unserializable). */
  write(key: string, value: unknown): boolean;
  remove(key: string): void;
}

export function createStorage({ backend, namespace, onError }: StorageOptions): KeyValueStorage {
  let reported = false;
  const fullKey = (key: string): string => `${namespace}:${key}`;
  // One toast is enough: autosave retries every few hundred ms and would spam the user.
  const fail = (): false => {
    if (!reported) {
      reported = true;
      onError('STORAGE_FULL');
    }
    return false;
  };

  return {
    read(key, parse) {
      try {
        const raw = backend?.getItem(fullKey(key)) ?? null;
        return raw === null ? null : parse(JSON.parse(raw));
      } catch {
        return null;
      }
    },

    write(key, value) {
      if (!backend) return fail();
      try {
        backend.setItem(fullKey(key), JSON.stringify(value));
        return true;
      } catch {
        return fail();
      }
    },

    remove(key) {
      try {
        backend?.removeItem(fullKey(key));
      } catch {
        // Best effort: a failing backend has nothing left to free.
      }
    },
  };
}
