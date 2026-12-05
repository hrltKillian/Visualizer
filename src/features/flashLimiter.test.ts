import { describe, expect, it } from 'vitest';
import type { OnsetList } from '../analysis/types.ts';
import { createRng } from '../core/rng.ts';
import { COINCIDENT_S, keepFlashOnsets } from './flashLimiter.ts';
import { PULSE_IDS, type PulseId } from './sources.ts';

function list(times: number[], strength = 1): OnsetList {
  return {
    times: Float64Array.from(times),
    strengths: new Float32Array(times.length).fill(strength),
  };
}

const EMPTY = list([]);

function lists(partial: Partial<Record<PulseId, OnsetList>>): Record<PulseId, OnsetList> {
  return { kick: EMPTY, snare: EMPTY, hat: EMPTY, beat: EMPTY, ...partial };
}

/** Sorted random onsets: `rate` events per second on average over `durationS`. */
function randomList(seed: number, durationS: number, rate: number): OnsetList {
  const rng = createRng(seed);
  const times = Array.from({ length: durationS * rate }, () => rng.next() * durationS).sort(
    (a, b) => a - b,
  );
  return { times: Float64Array.from(times), strengths: Float32Array.from(times, () => rng.next()) };
}

/** Flash starts: an event within COINCIDENT_S of the current flash's start joins that flash. */
function flashStarts(times: readonly number[]): number[] {
  const starts: number[] = [];
  for (const time of [...times].sort((a, b) => a - b)) {
    const last = starts.at(-1);
    if (last === undefined || time - last > COINCIDENT_S) starts.push(time);
  }
  return starts;
}

/** Largest number of flashes starting in any half-open one-second window (t − 1, t]. */
function maxPerWindow(times: readonly number[]): number {
  const sorted = flashStarts(times);
  let start = 0;
  let max = 0;
  for (let end = 0; end < sorted.length; end++) {
    while ((sorted[start] as number) <= (sorted[end] as number) - 1) start++;
    max = Math.max(max, end - start + 1);
  }
  return max;
}

describe('keepFlashOnsets', () => {
  it('keeps an event only while fewer than 3 kept events lie in the previous second', () => {
    const kept = keepFlashOnsets(lists({ kick: list([0, 0.1, 0.2, 0.3, 1, 1.15, 1.18]) }));
    // 0.3: three flashes in (−0.7, 0.3]. 1: 0 has left (0, 1]. 1.15: 0.1 has left (0.15, 1.15].
    // 1.18 is within COINCIDENT_S of 1.15: the same flash, kept for free.
    expect(Array.from(kept.kick.times)).toEqual([0, 0.1, 0.2, 1, 1.15, 1.18]);
  });

  it('merges coincident events of any source into one flash', () => {
    const kept = keepFlashOnsets(
      lists({
        kick: list([0, 0.5, 1]),
        beat: list([0, 0.5, 1]),
        hat: list([0.02, 0.25, 0.52, 0.75, 1.02]),
      }),
    );
    // Flashes start at 0, 0.25, 0.5 (kick + beat + hat count once each); 0.75 would be a 4th
    // in (−0.25, 0.75]; at 1 only 0.25 and 0.5 remain in (0, 1].
    expect(Array.from(kept.kick.times)).toEqual([0, 0.5, 1]);
    expect(Array.from(kept.beat.times)).toEqual([0, 0.5, 1]);
    expect(Array.from(kept.hat.times)).toEqual([0.02, 0.25, 0.52, 1.02]);
  });

  it('counts every pulse source together (WCAG counts flashes, not sources)', () => {
    const kept = keepFlashOnsets(
      lists({ kick: list([0]), snare: list([0.1]), hat: list([0.2]), beat: list([0.3, 1.25]) }),
    );
    expect(Array.from(kept.beat.times)).toEqual([1.25]);
    expect(Array.from(kept.hat.times)).toEqual([0.2]);
  });

  it('honours a custom rate and keeps strengths with their times', () => {
    const kept = keepFlashOnsets(lists({ snare: list([0, 0.5, 1.6], 0.4) }), 1);
    expect(Array.from(kept.snare.times)).toEqual([0, 1.6]);
    expect(Array.from(kept.snare.strengths)).toEqual([0.4, 0.4].map(Math.fround));
  });

  it('never lets a one-second window of the union hold more than 3 flashes', () => {
    const input = lists({
      kick: randomList(1, 30, 6),
      snare: randomList(2, 30, 4),
      hat: randomList(3, 30, 16),
      beat: randomList(4, 30, 2),
    });
    const kept = keepFlashOnsets(input);
    const union = PULSE_IDS.flatMap((id) => Array.from(kept[id].times));
    expect(maxPerWindow(union)).toBe(3);
    // Greedy keeps as much as allowed: about 3 events per second.
    expect(union.length).toBeGreaterThan(30 * 2.5);

    for (const id of PULSE_IDS) {
      const { times, strengths } = kept[id];
      const source = input[id];
      for (let i = 0; i < times.length; i++) {
        const j = source.times.indexOf(times[i] as number);
        expect(j).toBeGreaterThanOrEqual(0);
        expect(strengths[i]).toBe(source.strengths[j]);
        if (i > 0) expect(times[i]).toBeGreaterThan(times[i - 1] as number);
      }
    }
  });

  it('returns empty lists for empty input', () => {
    const kept = keepFlashOnsets(lists({}));
    for (const id of PULSE_IDS) expect(kept[id].times).toHaveLength(0);
  });
});
