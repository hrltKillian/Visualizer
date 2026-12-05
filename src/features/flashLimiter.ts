// Photosensitivity guard (WCAG 2.3.1): at most N flashes in any one-second window, counted across
// ALL pulse sources together. Runs on profile changes, never per frame.
import type { OnsetList } from '../analysis/types.ts';
import { PULSE_IDS, type PulseId } from './sources.ts';

const WINDOW_S = 1;
/** Events this close to a counted flash's start are the SAME flash (the eye sees one flash). */
export const COINCIDENT_S = 0.05;

interface PulseEvent {
  id: PulseId;
  index: number;
  time: number;
  kept: boolean;
}

/**
 * Greedy schedule over the union of every list in time order. An event within COINCIDENT_S of the
 * last counted flash joins it for free (a kick, an on-beat hat and the beat are one flash);
 * otherwise it starts a new flash when fewer than `maxPerSecond` flashes started in (t − 1 s, t].
 * So no half-open one-second window ever holds more than `maxPerSecond` flashes, where a flash is
 * a cluster of kept events spanning at most COINCIDENT_S. Returns the kept subset of each list.
 */
export function keepFlashOnsets(
  lists: Readonly<Record<PulseId, OnsetList>>,
  maxPerSecond = 3,
): Record<PulseId, OnsetList> {
  const events: PulseEvent[] = PULSE_IDS.flatMap((id) =>
    Array.from(lists[id].times, (time, index) => ({ id, index, time, kept: false })),
  );
  // Stable sort: simultaneous events keep the PULSE_IDS order, so the result is deterministic.
  events.sort((a, b) => a.time - b.time);

  const flashStarts: number[] = [];
  let windowStart = 0;
  for (const event of events) {
    const lastStart = flashStarts.at(-1);
    if (lastStart !== undefined && event.time - lastStart <= COINCIDENT_S) {
      event.kept = true;
      continue;
    }
    while (
      windowStart < flashStarts.length &&
      (flashStarts[windowStart] as number) <= event.time - WINDOW_S
    ) {
      windowStart++;
    }
    if (flashStarts.length - windowStart < maxPerSecond) {
      flashStarts.push(event.time);
      event.kept = true;
    }
  }

  const keptOf = (id: PulseId): OnsetList => {
    const kept = events.filter((event) => event.kept && event.id === id);
    return {
      times: Float64Array.from(kept, (event) => event.time),
      strengths: Float32Array.from(kept, (event) => lists[id].strengths[event.index] as number),
    };
  };
  return Object.fromEntries(PULSE_IDS.map((id) => [id, keptOf(id)])) as Record<PulseId, OnsetList>;
}
