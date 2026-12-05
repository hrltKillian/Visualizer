// Oscilloscope window: starting on a rising zero crossing keeps a periodic wave still on screen.

/** How far past `t` the trigger may look for a rising zero crossing (seconds). */
const TRIGGER_SEARCH_S = 0.01;

/**
 * Copies `out.length` samples of `mono` from the first rising zero crossing within 10 ms of `t`
 * (or from `t` itself when there is none). Samples outside the buffer read as 0.
 */
export function triggeredWindow(
  mono: Float32Array,
  sampleRate: number,
  t: number,
  out: Float32Array,
): void {
  const start = Math.round(t * sampleRate);
  const begin = risingZeroCrossing(mono, start, Math.round(TRIGGER_SEARCH_S * sampleRate));
  for (let k = 0; k < out.length; k++) {
    const i = begin + k;
    out[k] = i >= 0 && i < mono.length ? (mono[i] as number) : 0;
  }
}

/** First i in [start, start + span) with mono[i − 1] < 0 <= mono[i]; `start` when none. */
function risingZeroCrossing(mono: Float32Array, start: number, span: number): number {
  const from = Math.max(start, 1);
  const to = Math.min(start + span, mono.length);
  for (let i = from; i < to; i++) {
    if ((mono[i - 1] as number) < 0 && (mono[i] as number) >= 0) return i;
  }
  return start;
}
