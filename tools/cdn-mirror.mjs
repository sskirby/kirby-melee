// Serve the game's CDN files (three.js, React, ...) from local copies, for machines
// where jsDelivr is unreachable (cloud sandboxes, offline). Used by the UI tests and
// the reel recorder; set either or both:
//   THREE_PACKAGE_DIR  an unpacked npm `three` package
//   CDN_DIR            a folder laid out like cdn.jsdelivr.net, e.g. CDN_DIR/npm/react@19.3.1/+esm
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Route jsDelivr requests of a Playwright page or browser context to the local copies, if any are set. */
export async function routeCdn(target) {
  const threeDir = process.env.THREE_PACKAGE_DIR, cdnDir = process.env.CDN_DIR;
  if (!threeDir && !cdnDir) return;
  const serve = async (route, file) => route.fulfill({ body: await readFile(file), contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
  await target.route('https://cdn.jsdelivr.net/npm/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (threeDir && /^\/npm\/three@/.test(pathname)) return serve(route, path.join(threeDir, pathname.replace(/^\/npm\/three@[^/]+\//, '')));
    if (cdnDir) return serve(route, path.join(cdnDir, decodeURIComponent(pathname)));
    return route.continue();
  });
}
