// Vite builds the game into dist/ (what GitHub Pages serves) and runs the dev
// server behind `mise run serve`.
//
// The JSON in config/ is not bundled: the game fetches it at run time, so a
// modder can edit the files of a built copy (or the player's saved tweaks can
// patch them) without rebuilding. The build copies the folder as-is.
// (src/shipped-config.ts has a copy of its own, for what a mod leaves out.)
import { cpSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { loadConfig } from './src/config.ts';
import { rulesHash } from './src/gauntlet.ts';

const root = path.dirname(fileURLToPath(import.meta.url));

/** Copy config/ next to the built page, unchanged. */
function copyConfig(): Plugin {
  let outDir = '';
  return {
    name: 'kirby-melee:copy-config',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    writeBundle() { cpSync(path.join(root, 'config'), path.join(outDir, 'config'), { recursive: true }); },
  };
}

const shipped = await loadConfig(async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8')));

export default defineConfig({
  // Relative URLs, so the same build works at a site root and at
  // https://sskirby.github.io/kirby-melee/.
  base: './',
  // A missing file is a 404, as on GitHub Pages, not index.html: the game
  // tells a missing config file apart from a bad one.
  appType: 'mpa',
  publicDir: 'public', // the home-screen app's manifest and icon, copied as they are
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2000, // the game and three.js are ~1500 kB minified
  },
  server: {
    // The editor's save-and-reload rereads config/ through fetch; never serve it from cache.
    headers: { 'Cache-Control': 'no-store' },
  },
  // The commit this build is made from, and when: which release a page runs (src/release.ts).
  define: { __RELEASE__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev'), __BUILT__: String(Date.now()), __RULES__: JSON.stringify(rulesHash(shipped)) },
  // Tailwind writes the CSS for the utility classes the UI uses (styles.css imports it).
  plugins: [tailwindcss(), copyConfig()],
});
