// The /api routes of shared/api.ts as one connect middleware; any other path falls through.
import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import {
  type ApiErrorBody,
  EVENT_STREAM_TYPE,
  type LoadTrackEvent,
  type LoadTrackRequest,
  ROUTES,
} from '../shared/api.ts';
import { type AppError, appError } from '../shared/errors.ts';
import { isVideoId, type VideoId } from '../shared/youtube.ts';
import type { Cache } from './cache.ts';
import { isAllowed } from './guard.ts';
import type { Health } from './health.ts';
import type { Jobs } from './jobs.ts';

export type Route =
  | { name: 'health' | 'tracks' }
  | { name: 'track' | 'audio' | 'thumbnail'; id: VideoId }
  | { name: 'invalid-id' };

const TRACK_PATH = /^\/api\/tracks\/([^/]+)(?:\/(audio|thumbnail))?$/;
const MAX_BODY_CHARS = 1024;
const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

/** The route for an /api path, or null when unknown. Every :id is re-validated here. */
export function matchRoute(pathname: string): Route | null {
  if (pathname === ROUTES.health) return { name: 'health' };
  if (pathname === ROUTES.tracks) return { name: 'tracks' };
  const [, raw = '', sub] = TRACK_PATH.exec(pathname) ?? [];
  if (raw === '') return null;
  if (!isVideoId(raw)) return { name: 'invalid-id' };
  return { name: sub === 'audio' || sub === 'thumbnail' ? sub : 'track', id: raw };
}

export interface RouterDeps {
  cache: Cache;
  health: Pick<Health, 'get'>;
  jobs: Pick<Jobs, 'subscribe'>;
}

export type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

export function createRouter({ cache, health, jobs }: RouterDeps): Middleware {
  const loadTrack = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const id = await readId(req);
    if (id === null) return sendError(res, 400, appError('INVALID_URL'));
    res.writeHead(200, { ...NO_STORE, 'Content-Type': EVENT_STREAM_TYPE });
    res.flushHeaders();
    const send = (event: LoadTrackEvent): void => {
      res.write(`${JSON.stringify(event)}\n`);
      if (event.type === 'done' || event.type === 'error') res.end();
    };
    // res 'close' (not req 'close', which fires once the body is read): the client left mid-stream.
    let unsubscribe: (() => void) | null = null;
    let gone = false;
    res.on('close', () => {
      if (res.writableEnded) return;
      gone = true;
      unsubscribe?.();
    });
    const hit = await cache.touch(id);
    // An entry whose audio was purged (the cache lives in a purgeable folder) downloads again.
    if (hit !== null && (await cache.file(id, 'audio')) !== null) {
      return send({ type: 'done', track: hit, cached: true });
    }
    if (!gone) unsubscribe = jobs.subscribe(id, send);
  };

  const sendFile = async (res: ServerResponse, id: VideoId, stem: 'audio' | 'thumb') => {
    const file = await cache.file(id, stem);
    if (file === null) return sendError(res, 404, appError('NOT_FOUND'));
    res.writeHead(200, {
      'Content-Type': file.mime,
      'Content-Length': file.bytes,
      'Cache-Control': 'private',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(createReadStream(file.path), res);
  };

  const dispatch = async (req: IncomingMessage, res: ServerResponse, route: Route) => {
    const key = `${route.name} ${req.method}`;
    if (route.name === 'invalid-id') return sendError(res, 400, appError('INVALID_URL'));
    if (key === 'health GET') return sendJson(res, 200, await health.get());
    if (key === 'tracks GET') return sendJson(res, 200, await cache.list());
    if (key === 'tracks POST') return loadTrack(req, res);
    if (!('id' in route)) return sendError(res, 405, appError('NOT_FOUND', `${key} not allowed`));
    if (key === 'thumbnail GET') return sendFile(res, route.id, 'thumb');
    if (key === 'audio GET') {
      // Playing a track counts as a use for the history and the eviction order.
      if ((await cache.touch(route.id)) === null) return sendError(res, 404, appError('NOT_FOUND'));
      return sendFile(res, route.id, 'audio');
    }
    if (key === 'track DELETE') {
      if (!(await cache.remove(route.id))) return sendError(res, 404, appError('NOT_FOUND'));
      res.writeHead(204, NO_STORE).end();
      return;
    }
    return sendError(res, 405, appError('NOT_FOUND', `${key} not allowed`));
  };

  return (req, res, next) => {
    const pathname = (req.url ?? '').split('?', 1)[0] ?? '';
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return next();
    if (!isAllowed(req.method, req.headers)) return sendError(res, 403, appError('FORBIDDEN'));
    const route = matchRoute(pathname);
    if (route === null) return sendError(res, 404, appError('NOT_FOUND'));
    dispatch(req, res, route).catch((error: unknown) => {
      if (res.headersSent) res.destroy();
      else sendError(res, 500, appError('UNKNOWN', String(error)));
    });
  };
}

/** The validated id of a LoadTrackRequest body, or null. Never a URL: only an 11-char id. */
async function readId(req: IncomingMessage): Promise<VideoId | null> {
  req.setEncoding('utf8');
  let body = '';
  // Keep reading past the limit (stopping would destroy the socket) but stop storing.
  for await (const chunk of req) if (body.length <= MAX_BODY_CHARS) body += chunk;
  try {
    const { id } = JSON.parse(body) as Partial<LoadTrackRequest>;
    return typeof id === 'string' && isVideoId(id) ? id : null;
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...NO_STORE, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, error: AppError): void {
  sendJson(res, status, { error } satisfies ApiErrorBody);
}
