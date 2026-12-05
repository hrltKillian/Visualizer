// Audio contracts: where the bytes come from and how they are played.
import type { VideoId } from '../../shared/youtube.ts';
import type { HeardTime } from '../core/types.ts';

export const LOAD_STEPS = ['fetching', 'downloading', 'decoding', 'analyzing'] as const;
export type LoadStep = (typeof LOAD_STEPS)[number];

export type TrackSource =
  | { kind: 'youtube'; id: VideoId; start?: number }
  | { kind: 'file'; file: File };

export interface TrackInfo {
  /** 'yt:<id>' | 'file:<name>:<size>' */
  key: string;
  videoId: VideoId | null;
  title: string;
  artist: string | null;
  /** seconds */
  duration: number;
  thumbnailUrl: string | null;
}

export interface LoadedAudio {
  info: TrackInfo;
  bytes: ArrayBuffer;
  mime: string;
}

export interface DecodedAudio {
  sampleRate: number;
  mono: Float32Array;
  duration: number;
}

/** Reports the running load step and its 0..1 progress (0 when unknown). */
export type LoadProgress = (step: LoadStep, progress: number) => void;

/** The ONLY owner of the <audio> element and its Web Audio graph (audio/player.ts). */
export interface Player {
  /**
   * Replaces the current audio and resolves on loadedmetadata, so the duration can be checked
   * against MAX_DURATION_S before decoding. Rejects with an AppError: DECODE_FAILED when the
   * browser cannot read the media, CANCELLED when `signal` aborts first.
   */
  load(audio: LoadedAudio, signal?: AbortSignal): Promise<void>;
  /** Stops playback and releases the media (object URL included). */
  unload(): void;
  /**
   * Starts or resumes playback. Resolves false when the autoplay policy blocks it (no user
   * gesture yet, e.g. a file dropped on a fresh page): the UI then shows "Click to start", whose
   * click calls play() again from a gesture.
   */
  play(): Promise<boolean>;
  pause(): void;
  /** Clamped to [0, duration]. */
  seek(seconds: number): void;
  /** Output gain 0..1 (mute is volume 0, decided by the caller). */
  setVolume(volume: number): void;
  readonly paused: boolean;
  /** Seconds; 0 before load resolves. */
  readonly duration: number;
  /** <audio>.currentTime */
  mediaTime(): number;
  /** Seconds between the media clock and the speakers: AudioContext baseLatency + outputLatency, re-read about once per second. */
  outputLatency(): number;
  /** Fires on every play/pause transition, including the pause at the end of the track. */
  onPlayingChange(cb: (playing: boolean) => void): () => void;
  onEnded(cb: () => void): () => void;
}

/** Heard track time for the realtime loop while a track plays (audio/mediaClock.ts). */
export interface MediaClock {
  /**
   * Heard time at the rAF timestamp `nowMs`: the media time, extrapolated between its coarse
   * updates and slewed by 10 % while the error stays under 50 ms (larger errors snap and flag
   * `seeked`), minus the output latency, minus settings.avOffsetMs / 1000 (positive offset =
   * visuals later). A latency + offset change over 50 ms, or a frame gap over 100 ms while
   * playing (hidden tab), also flags `seeked`. Frozen while paused; `playing` mirrors the player.
   */
  heard(nowMs: number): HeardTime;
}
