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
  /** The runtime yt-dlp solves YouTube's JS challenges with ('node' when Deno is missing). */
  jsRuntime: 'deno' | 'node';
}

/** Body of every non-2xx JSON response of the local API (inside a stream: an 'error' event). */
export interface ApiErrorBody {
  error: AppError;
}

/** Content-Type of the POST /api/tracks event stream: one LoadTrackEvent JSON per line. */
export const EVENT_STREAM_TYPE = 'application/x-ndjson';

export interface LoadTrackRequest {
  id: string;
}

export type LoadTrackEvent =
  | { type: 'step'; step: 'fetching' | 'downloading' }
  | { type: 'progress'; ratio: number }
  /** cached: answered from the disk cache, no download (tests and the debug panel). */
  | { type: 'done'; track: TrackMeta; cached: boolean }
  | { type: 'error'; error: AppError };
