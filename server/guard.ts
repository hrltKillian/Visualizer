// Same-origin guard for every /api request (pure). Vite's host check already ran before it,
// which blocks DNS rebinding; this refuses requests made by other origins, localhost ports included.
import type { IncomingHttpHeaders } from 'node:http';

/** Fetch metadata values a browser only sends for this app's own pages (or a typed URL). */
const SAME_ORIGIN_SITES: ReadonlySet<string | undefined> = new Set(['same-origin', 'none']);

/**
 * True when the request comes from this origin: Sec-Fetch-Site same-origin or none, else an Origin
 * equal to http://<Host>. A POST must also be application/json, which forces a CORS preflight
 * (never answered) on any foreign page.
 */
export function isAllowed(method: string | undefined, headers: IncomingHttpHeaders): boolean {
  const sameOrigin =
    SAME_ORIGIN_SITES.has(headers['sec-fetch-site']) ||
    (headers.host !== undefined && headers.origin === `http://${headers.host}`);
  return sameOrigin && (method !== 'POST' || isJson(headers['content-type']));
}

function isJson(contentType: string | undefined): boolean {
  return contentType?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}
