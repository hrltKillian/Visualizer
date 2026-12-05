// Core contracts: time, randomness and state. Pure types, no runtime code.

/** One rendered frame's timing. The SAME shape drives realtime playback and offline export. */
export interface Tick {
  /** Heard track time in seconds (latency-compensated). Frozen while paused. */
  time: number;
  /** Clock step in seconds (realtime: clamped to <= 0.1; fixed-step: 1/fps). Keeps running while paused. */
  dt: number;
  /** Monotonic frame index (seeds grain and per-frame hashes). */
  frame: number;
  /** True on the frame right after a seek or a time discontinuity. */
  seeked: boolean;
  /** False while paused: motion and rate params freeze, transitions still advance with dt. */
  playing: boolean;
}

export interface Clock {
  next(): Tick;
}

export interface HeardTime {
  time: number;
  seeked: boolean;
  playing: boolean;
}

export interface FixedStepClockOptions {
  /** Seconds during which `time` is held at `start` while dt/frame advance (export pre-roll at 0). */
  holdS?: number;
}

/** Deterministic PRNG. Never use Math.random in visual code. */
export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform integer in [0, n). */
  int(n: number): number;
}

export type Unsubscribe = () => void;

/** Tiny observable store: the only shared mutable application state. */
export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((state: T) => Partial<T>)): void;
  /** Calls `cb` when the selected slice changes (Object.is). Returns an unsubscribe function. */
  select<K>(selector: (state: T) => K, cb: (value: K, previous: K) => void): Unsubscribe;
}
