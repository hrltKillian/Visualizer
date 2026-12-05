// Audio contracts: where the bytes come from and how they are played.
import type { VideoId } from '../../shared/youtube.ts';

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

export interface Player {
  /** Resolves on loadedmetadata (duration known) — checked against MAX_DURATION_S before decoding. */
  load(audio: LoadedAudio): Promise<void>;
  unload(): void;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  readonly paused: boolean;
  readonly duration: number;
  /** <audio>.currentTime */
  mediaTime(): number;
  /** baseLatency + outputLatency, refreshed about once per second. */
  outputLatency(): number;
  /** True when the AudioContext runs (autoplay gesture satisfied). */
  readonly unlocked: boolean;
  onEnded(cb: () => void): () => void;
}
