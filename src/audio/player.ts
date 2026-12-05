// The only owner of the <audio> element and its Web Audio graph: element → source → gain →
// speakers. Transport, volume (through the gain) and the output-latency readout.
import { appError } from '../../shared/errors.ts';
import { clamp } from '../core/math.ts';
import type { LoadedAudio, Player } from './types.ts';

/** Time constant of the volume ramp: short enough to feel instant, long enough to never click. */
const VOLUME_RAMP_S = 0.015;
const LATENCY_REFRESH_MS = 1000;
/** Bounds the wait on AudioContext.resume(), which can stay pending forever without activation. */
const RESUME_TIMEOUT_MS = 500;

interface Graph {
  element: HTMLAudioElement;
  context: AudioContext;
  gain: GainNode;
}

/** True when `promise` resolves within `ms`; false when it rejects or takes longer. */
function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([
    promise.then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ]);
}

function isAutoplayBlock(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotAllowedError';
}

export function createPlayer(): Player {
  let graph: Graph | null = null;
  let objectUrl: string | null = null;
  let volume = 1;
  let latency = 0;
  let latencyReadMs = Number.NEGATIVE_INFINITY;
  const playingListeners = new Set<(playing: boolean) => void>();
  const endedListeners = new Set<() => void>();

  // Created on the first load, then kept for the page's life: an element accepts only ONE
  // MediaElementAudioSourceNode. A context created before any gesture starts suspended; play()
  // resumes it.
  function ensureGraph(): Graph {
    if (graph) return graph;
    const element = new Audio();
    element.preload = 'auto';
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.value = volume;
    context.createMediaElementSource(element).connect(gain).connect(context.destination);
    element.addEventListener('play', () => {
      for (const cb of playingListeners) cb(true);
    });
    element.addEventListener('pause', () => {
      for (const cb of playingListeners) cb(false);
    });
    element.addEventListener('ended', () => {
      for (const cb of endedListeners) cb();
    });
    graph = { element, context, gain };
    return graph;
  }

  function unload(): void {
    if (graph) {
      const { element } = graph;
      element.pause();
      element.removeAttribute('src');
      // Aborts the fetch of the old blob and resets duration/currentTime.
      element.load();
    }
    if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  function duration(): number {
    // NaN until loadedmetadata; Infinity (a live stream) is kept so the caller refuses it.
    const seconds = graph?.element.duration ?? 0;
    return Number.isNaN(seconds) ? 0 : seconds;
  }

  function subscribe<T>(set: Set<T>, cb: T): () => void {
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  }

  return {
    load(audio: LoadedAudio, signal?: AbortSignal): Promise<void> {
      const { element } = ensureGraph();
      unload();
      if (signal?.aborted) return Promise.reject(appError('CANCELLED'));
      return new Promise<void>((resolve, reject) => {
        const settle = (error?: unknown): void => {
          element.removeEventListener('loadedmetadata', onMetadata);
          element.removeEventListener('error', onError);
          signal?.removeEventListener('abort', onAbort);
          if (error === undefined) resolve();
          else reject(error);
        };
        const onMetadata = (): void => settle();
        const onError = (): void =>
          settle(
            appError(
              'DECODE_FAILED',
              element.error?.message || `media error ${element.error?.code}`,
            ),
          );
        const onAbort = (): void => settle(appError('CANCELLED'));
        element.addEventListener('loadedmetadata', onMetadata);
        element.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort);
        objectUrl = URL.createObjectURL(new Blob([audio.bytes], { type: audio.mime }));
        element.src = objectUrl;
      });
    },

    unload,

    /**
     * Never hangs, and resolves false only when the autoplay policy blocks the start:
     * - without sticky user activation (a file dropped on a fresh page) nothing is attempted;
     * - otherwise resume() and element.play() both start synchronously, still inside the
     *   caller's gesture; element.play() settles promptly (NotAllowedError = blocked), and
     *   resume() is bounded by RESUME_TIMEOUT_MS. A context that did not resume would play the
     *   media silently, so the element is paused again and false is returned.
     * Other play() failures (an AbortError from a pause or unload meanwhile) are not a block: they
     * resolve true and the real state arrives through onPlayingChange.
     */
    async play(): Promise<boolean> {
      const { element, context } = ensureGraph();
      if (navigator.userActivation?.hasBeenActive === false) return false;
      const resumed =
        context.state === 'running'
          ? Promise.resolve(true)
          : settlesWithin(context.resume(), RESUME_TIMEOUT_MS);
      const notBlocked = element.play().then(
        () => true,
        (error: unknown) => !isAutoplayBlock(error),
      );
      const [isResumed, isNotBlocked] = await Promise.all([resumed, notBlocked]);
      if (!isNotBlocked) return false;
      if (!isResumed) {
        element.pause();
        return false;
      }
      return true;
    },

    pause(): void {
      graph?.element.pause();
    },

    seek(seconds: number): void {
      if (!graph || objectUrl === null) return;
      graph.element.currentTime = clamp(seconds, 0, duration());
    },

    setVolume(next: number): void {
      volume = clamp(next, 0, 1);
      if (!graph) return;
      const { context, gain } = graph;
      gain.gain.setTargetAtTime(volume, context.currentTime, VOLUME_RAMP_S);
    },

    get paused(): boolean {
      return graph?.element.paused ?? true;
    },

    get duration(): number {
      return duration();
    },

    mediaTime(): number {
      return graph?.element.currentTime ?? 0;
    },

    outputLatency(): number {
      const now = performance.now();
      if (graph && now - latencyReadMs >= LATENCY_REFRESH_MS) {
        // Safari has no outputLatency; some browsers report 0 until the output starts.
        latency = (graph.context.baseLatency || 0) + (graph.context.outputLatency || 0);
        latencyReadMs = now;
      }
      return latency;
    },

    onPlayingChange: (cb) => subscribe(playingListeners, cb),
    onEnded: (cb) => subscribe(endedListeners, cb),
  };
}
