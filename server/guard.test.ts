import type { IncomingHttpHeaders } from 'node:http';
import { describe, expect, it } from 'vitest';
import { isAllowed } from './guard.ts';

const HOST = 'localhost:5173';
const JSON_TYPE = 'application/json';

const CASES: ReadonlyArray<readonly [string, string, IncomingHttpHeaders, boolean]> = [
  ['same-origin fetch', 'GET', { host: HOST, 'sec-fetch-site': 'same-origin' }, true],
  ['typed in the address bar', 'GET', { host: HOST, 'sec-fetch-site': 'none' }, true],
  [
    'same-site: another localhost port',
    'GET',
    { host: HOST, 'sec-fetch-site': 'same-site', origin: 'http://localhost:3000' },
    false,
  ],
  [
    'cross-site page',
    'GET',
    { host: HOST, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
    false,
  ],
  [
    'cross-site, no Origin (an <audio src>)',
    'GET',
    { host: HOST, 'sec-fetch-site': 'cross-site' },
    false,
  ],
  ['no fetch metadata, Origin matches', 'GET', { host: HOST, origin: `http://${HOST}` }, true],
  [
    'no fetch metadata, Origin mismatch',
    'GET',
    { host: HOST, origin: 'http://127.0.0.1:5173' },
    false,
  ],
  ['no fetch metadata, https Origin', 'GET', { host: HOST, origin: `https://${HOST}` }, false],
  ['no headers at all (bare curl)', 'GET', { host: HOST }, false],
  ['no Host, no metadata', 'GET', { origin: 'http://undefined' }, false],
  [
    'POST with JSON',
    'POST',
    { host: HOST, 'sec-fetch-site': 'same-origin', 'content-type': JSON_TYPE },
    true,
  ],
  [
    'POST with JSON and charset',
    'POST',
    {
      host: HOST,
      'sec-fetch-site': 'same-origin',
      'content-type': 'Application/JSON; charset=utf-8',
    },
    true,
  ],
  ['POST without content type', 'POST', { host: HOST, 'sec-fetch-site': 'same-origin' }, false],
  [
    'POST as a simple form (no preflight)',
    'POST',
    { host: HOST, 'sec-fetch-site': 'same-origin', 'content-type': 'text/plain' },
    false,
  ],
  [
    'cross-site POST with JSON',
    'POST',
    {
      host: HOST,
      'sec-fetch-site': 'cross-site',
      origin: 'https://evil.example',
      'content-type': JSON_TYPE,
    },
    false,
  ],
  ['DELETE same-origin', 'DELETE', { host: HOST, 'sec-fetch-site': 'same-origin' }, true],
];

describe('isAllowed', () => {
  it.each(CASES)('%s', (_, method, headers, expected) => {
    expect(isAllowed(method, headers)).toBe(expected);
  });
});
