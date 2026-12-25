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
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { balanceOf } from './tools/balance.ts';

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

/**
 * The rulesHash of config/, for a release: no other copy can send a run to the leaderboard. (The names are put together
 * so that Vite doesn't see them: it would restart the dev server at every change to these files or config/, and fail with a broken one.)
 */
async function releaseRules(): Promise<string> {
  if (!process.env.GITHUB_SHA) return '';
  const load = <T>(file: string) => import(pathToFileURL(path.join(root, 'src', file)).href) as Promise<T>;
  const { loadConfig } = await load<typeof import('./src/config.ts')>('config.ts');
  const { rulesHash } = await load<typeof import('./src/gauntlet.ts')>('gauntlet.ts');
  return rulesHash(await loadConfig(async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'))));
}

export default defineConfig({
  // Relative URLs, so the same build works at a site root and at
  // https://sskirby.github.io/star-melee/.
  base: './',
  // A missing file is a 404, as on GitHub Pages, not index.html: the game
  // tells a missing config file apart from a bad one.
  appType: 'mpa',
  publicDir: 'public', // the home-screen app's manifest and icon, copied as they are
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2000, // the game is ~1000 kB minified, three.js and React ~850
    // three.js and React get a file of their own, which keeps its name, and so its place in players' browsers, when a
    // release changes only the game, unless the game then uses something new from three.js: a file holds only what is used.
    // (Sentry and PeerJS, loaded later, keep theirs too: they share nothing with the game's own file.)
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/](three|react|react-dom|scheduler)[\\/]/ }] } } },
  },
  server: {
    // The editor's save-and-reload rereads config/ through fetch; never serve it from cache.
    headers: { 'Cache-Control': 'no-store' },
  },
  // The commit this build is made from, and when: which release a page runs (src/release.ts).
  define: { __RELEASE__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev'), __BUILT__: String(Date.now()), __RULES__: JSON.stringify(await releaseRules()), __BALANCE__: JSON.stringify(balanceOf(root)) },
  // Tailwind writes the CSS for the utility classes the UI uses (styles.css imports it).
  plugins: [tailwindcss(), copyConfig()],
});
