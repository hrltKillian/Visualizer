// In-flight loads: one per id, shared by every subscriber, cancelled when the last one leaves.
import type { LoadTrackEvent } from '../shared/api.ts';
import type { VideoId } from '../shared/youtube.ts';

export type Listener = (event: LoadTrackEvent) => void;

/** Starts a load once `after` settles; returns its cancel function (see load.ts). */
export type StartLoad = (id: VideoId, emit: Listener, after: Promise<void>) => () => Promise<void>;

export interface Jobs {
  /**
   * Joins the load of `id`, starting it if needed; the listener gets the last event at once.
   * Returns unsubscribe: the last subscriber leaving before the end cancels the load.
   */
  subscribe(id: VideoId, listener: Listener): () => void;
  /** Cancels every load (server shutdown). */
  killAll(): Promise<void>;
}

interface Job {
  listeners: Set<Listener>;
  lastEvent: LoadTrackEvent | null;
  cancel: () => Promise<void>;
}

export function createJobs(start: StartLoad): Jobs {
  const live = new Map<VideoId, Job>();
  // Cancellations still running: a new load of the same id waits for its predecessor's cleanup.
  const stopping = new Map<VideoId, Promise<void>>();

  const stop = (id: VideoId, job: Job): void => {
    live.delete(id);
    const done = job.cancel().catch(() => undefined);
    stopping.set(id, done);
    void done.then(() => {
      if (stopping.get(id) === done) stopping.delete(id);
    });
  };

  const create = (id: VideoId): Job => {
    const job: Job = { listeners: new Set(), lastEvent: null, cancel: async () => {} };
    live.set(id, job);
    const emit: Listener = (event) => {
      job.lastEvent = event;
      const ended = event.type === 'done' || event.type === 'error';
      if (ended && live.get(id) === job) live.delete(id);
      for (const listener of [...job.listeners]) listener(event);
    };
    // Assigned after: start() emits its first event synchronously, into lastEvent.
    job.cancel = start(id, emit, stopping.get(id) ?? Promise.resolve());
    return job;
  };

  return {
    subscribe(id, listener) {
      const job = live.get(id) ?? create(id);
      job.listeners.add(listener);
      if (job.lastEvent !== null) listener(job.lastEvent);
      return () => {
        job.listeners.delete(listener);
        if (job.listeners.size === 0 && live.get(id) === job) stop(id, job);
      };
    },
    async killAll() {
      for (const [id, job] of live) stop(id, job);
      await Promise.all(stopping.values());
    },
  };
}
