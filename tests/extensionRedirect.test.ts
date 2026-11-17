import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADD_TO_CHROME_PATH } from '../src/AddToChrome';

type Redirect = { source: string; destination: string; permanent?: boolean; statusCode?: number; has?: { type: string; value: string }[] };
const config = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'vercel.json'), 'utf8')) as {
  redirects: Redirect[];
  rewrites: unknown[];
};
const STORE = /^https:\/\/chromewebstore\.google\.com\/detail\/[a-p]{32}$/;

describe('Chrome extension redirects', () => {
  it('every redirect goes to the same store listing, as a 302 (temporary)', () => {
    const destinations = new Set(config.redirects.map((r) => r.destination));
    expect(destinations.size).toBe(1);
    expect([...destinations][0]).toMatch(STORE);
    for (const r of config.redirects) {
      expect(r.statusCode).toBe(302);
      expect(r.permanent).toBeUndefined();
    }
  });

  it('/extension and /chrome are redirected, nothing else on tracemoney.app', () => {
    const paths = config.redirects.filter((r) => !r.has);
    expect(paths).toHaveLength(1);
    const match = (path: string) => new RegExp(`^${paths[0]!.source.replace('/:path', '/')}$`).test(path);
    expect(match(ADD_TO_CHROME_PATH)).toBe(true);
    expect(match('/chrome')).toBe(true);
    for (const other of ['/', '/plans', '/extensions', '/chrome/x', '/privacy']) expect(match(other)).toBe(false);
  });

  it('only get.tracemoney.app redirects every path', () => {
    const hosted = config.redirects.filter((r) => r.has);
    expect(hosted).toEqual([expect.objectContaining({ source: '/(.*)', has: [{ type: 'host', value: 'get.tracemoney.app' }] })]);
  });
});
