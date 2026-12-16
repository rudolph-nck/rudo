import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Build stamp: version + date + commit, e.g. 1.2.0-20261216-abc1234. Shown in Settings, written into the page's
// <meta name="cwh-build"> (so the update script knows which version is live) and used as the release folder name.
const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'local';
  }
})();
const built = new Date();
const BUILD = `${version}-${built.toISOString().slice(0, 10).replace(/-/g, '')}-${commit}`;

// One self-contained index.html: JS, CSS and the Plus Jakarta Sans font files are all inlined,
// so the page opens straight from the shared folder with no network and nothing to host.
export default defineConfig({
  plugins: [react(), viteSingleFile(), { name: 'cwh-build', transformIndexHtml: (html) => html.replace('<title>', `<meta name="cwh-build" content="${BUILD}" />\n    <title>`) }],
  define: { __BUILD__: JSON.stringify({ id: BUILD, version, commit, built: built.toISOString() }) },
  base: './',
  build: {
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    target: 'es2022',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
