import { describe, expect, it, vi } from 'vitest';
import type { LoadTrackEvent } from '../shared/api.ts';
import type { VideoId } from '../shared/youtube.ts';
import { createJobs, type Listener } from './jobs.ts';

const ID = 'dQw4w9WgXcQ' as VideoId;
const FETCHING: LoadTrackEvent = { type: 'step', step: 'fetching' };
const ERROR: LoadTrackEvent = { type: 'error', error: { code: 'UNKNOWN' } };

/** A start() that records its runs and emits fetching synchronously, like load.ts. */
function fakeStart() {
  const runs: { emit: Listener; after: Promise<void>; cancel: ReturnType<typeof vi.fn> }[] = [];
  let release = (): void => {};
  const cancelled = new Promise<void>((resolve) => {
    release = resolve;
  });
  const start = (_id: VideoId, emit: Listener, after: Promise<void>) => {
    const cancel = vi.fn(() => cancelled);
    runs.push({ emit, after, cancel });
    emit(FETCHING);
    return cancel;
  };
  return { start, runs, release };
}

describe('createJobs', () => {
  it('shares one load and replays the last event to a late subscriber', () => {
    const { start, runs } = fakeStart();
    const jobs = createJobs(start);
    const first = vi.fn();
    const second = vi.fn();
    jobs.subscribe(ID, first);
    runs[0]?.emit({ type: 'progress', ratio: 0.5 });
    jobs.subscribe(ID, second);
    expect(runs).toHaveLength(1);
    expect(first.mock.calls).toEqual([[FETCHING], [{ type: 'progress', ratio: 0.5 }]]);
    expect(second.mock.calls).toEqual([[{ type: 'progress', ratio: 0.5 }]]);
  });

  it('cancels only when the last subscriber leaves before the end', () => {
    const { start, runs } = fakeStart();
    const jobs = createJobs(start);
    const leaveFirst = jobs.subscribe(ID, vi.fn());
    const leaveSecond = jobs.subscribe(ID, vi.fn());
    leaveFirst();
    expect(runs[0]?.cancel).not.toHaveBeenCalled();
    leaveSecond();
    expect(runs[0]?.cancel).toHaveBeenCalledOnce();
  });

  it('forgets a finished load: leaving after the end cancels nothing, the next call starts anew', () => {
    const { start, runs } = fakeStart();
    const jobs = createJobs(start);
    const leave = jobs.subscribe(ID, vi.fn());
    runs[0]?.emit(ERROR);
    leave();
    expect(runs[0]?.cancel).not.toHaveBeenCalled();
    jobs.subscribe(ID, vi.fn());
    expect(runs).toHaveLength(2);
  });

  it('starts a new load of the same id only after the cancelled one cleaned up', async () => {
    const { start, runs, release } = fakeStart();
    const jobs = createJobs(start);
    jobs.subscribe(ID, vi.fn())();
    jobs.subscribe(ID, vi.fn());
    expect(runs).toHaveLength(2);
    let started = false;
    void runs[1]?.after.then(() => {
      started = true;
    });
    await Promise.resolve();
    expect(started).toBe(false);
    release();
    await vi.waitFor(() => expect(started).toBe(true));
  });

  it('killAll cancels every running load and waits for them', async () => {
    const { start, runs, release } = fakeStart();
    const jobs = createJobs(start);
    jobs.subscribe(ID, vi.fn());
    jobs.subscribe('-abcdefghij' as VideoId, vi.fn());
    const killed = jobs.killAll();
    expect(runs.map((run) => run.cancel.mock.calls.length)).toEqual([1, 1]);
    release();
    await killed;
  });
});
