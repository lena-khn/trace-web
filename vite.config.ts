import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const here = import.meta.dirname;

/**
 * Trace Web App. src/shared holds the design system and data code shared in spirit with the Chrome
 * extension (copied, not linked: each project builds and deploys on its own). Both talk to the same
 * Supabase project, so one Trace login works in both.
 */
export default defineConfig({
  root: here,
  envDir: here,
  plugins: [react()],
  server: { port: 8082, strictPort: true },
  preview: { port: 8082, strictPort: true },
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    // The legal pages are plain HTML (readable without JavaScript, by people and crawlers);
    // Vercel's cleanUrls serves privacy.html at /privacy, refunds.html at /refunds, terms.html at /terms.
    rollupOptions: {
      input: {
        main: resolve(here, 'index.html'),
        privacy: resolve(here, 'privacy.html'),
        refunds: resolve(here, 'refunds.html'),
        terms: resolve(here, 'terms.html'),
      },
    },
  },
  test: {
    root: here,
    include: ['tests/**/*.test.ts'],
  },
});
