import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGAL_LINKS, LEGAL_VERSION, SUPPORT_EMAIL } from '../src/legal';

const root = resolve(import.meta.dirname, '..');
const pages = ['privacy', 'refunds', 'terms'] as const;
const read = (f: string) => readFileSync(resolve(root, f), 'utf8');

describe('legal pages', () => {
  for (const page of pages) {
    const html = read(`${page}.html`);

    it(`${page}: prints the version users accept`, () => {
      expect(html).toContain(`Version ${LEGAL_VERSION}`);
    });

    it(`${page}: canonical URL is the clean public path`, () => {
      expect(html).toContain(`<link rel="canonical" href="https://tracemoney.app${LEGAL_LINKS[page]}" />`);
    });

    it(`${page}: links the other two pages and support`, () => {
      for (const other of pages) expect(html).toContain(`href="${LEGAL_LINKS[other]}"`);
      expect(html).toContain(`mailto:${SUPPORT_EMAIL}`);
    });

    it(`${page}: no placeholders or noindex`, () => {
      expect(html).not.toMatch(/\(confirm\)|TODO|TBD|lorem|placeholder|\[[A-Z ]{3,}\]/i);
      expect(html).not.toMatch(/noindex/i);
    });
  }

  it('Privacy Policy carries the Google Limited Use disclosure', () => {
    expect(read('privacy.html')).toContain('Google API Services User Data Policy');
    expect(read('privacy.html')).toContain('Limited Use requirements');
  });

  it('every page is a build input and Vercel serves clean URLs', () => {
    const vite = read('vite.config.ts');
    for (const page of pages) expect(vite).toContain(`'${page}.html'`);
    expect(JSON.parse(read('vercel.json')).cleanUrls).toBe(true);
  });
});
