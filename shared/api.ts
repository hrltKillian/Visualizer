// HTTP contract between the browser and the local yt-dlp API (server/). Types and routes only.
import type { AppError } from './errors.ts';
import type { VideoId } from './youtube.ts';

export const ROUTES = {
  /** GET → HealthResponse */
  health: '/api/health',
  /** GET → TrackMeta[] (history) · POST LoadTrackRequest (application/json) → NDJSON LoadTrackEvent* */
  tracks: '/api/tracks',
  /** DELETE → 204 */
  track: (id: VideoId) => `/api/tracks/${id}`,
  /** GET → audio bytes (Content-Type from the file extension, Content-Length) */
  audio: (id: VideoId) => `/api/tracks/${id}/audio`,
  /** GET → thumbnail image, same-origin so it can be read into a canvas */
  thumbnail: (id: VideoId) => `/api/tracks/${id}/thumbnail`,
} as const;

export interface TrackMeta {
  id: VideoId;
  title: string;
  artist: string | null;
  channel: string | null;
  /** seconds */
  duration: number;
  audioMime: string;
  bytes: number;
  hasThumbnail: boolean;
  /** epoch ms */
  addedAt: number;
  /** epoch ms */
  lastPlayedAt: number;
}

export interface HealthResponse {
  ytdlp: { version: string } | null;
  jsRuntime: 'deno' | 'node' | null;
  cache: { tracks: number; bytes: number; capBytes: number };
  maxDurationS: number;
}

export interface LoadTrackRequest {
  id: string;
}

export type LoadTrackEvent =
  | { type: 'step'; step: 'fetching' | 'downloading' }
  | { type: 'progress'; ratio: number }
  | { type: 'done'; track: TrackMeta; cached: boolean }
  | { type: 'error'; error: AppError };
