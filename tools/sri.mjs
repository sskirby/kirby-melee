#!/usr/bin/env node
// Subresource Integrity for the libraries the game loads from the jsDelivr CDN.
//
//   mise exec -- node tools/sri.mjs           check the hashes in the pages and src/net.js
//   mise exec -- node tools/sri.mjs --write   recompute them and write them back
//
// Run --write after changing a library version in an import map or in src/net.js.
// The hashes come from the files as published on npm (downloaded from registry.npmjs.org),
// not from the CDN, so a CDN that serves anything else than what was published fails the check
// in the browser. jsDelivr serves /npm/<package>@<version>/<path> byte for byte from npm, so
// every URL has to be pinned to an exact version and point at a real file (no +esm, no ranges).
//
// For each page it follows the module graph: the page's own module scripts and the local
// modules they import, then every CDN module those reach (three.module.js imports
// three.core.js, the addons import each other), and writes one integrity entry per CDN file
// into the page's import map.

import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index.html', 'tools/ship-gallery.html'];
const NET_JS = 'src/net.js';
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[^/@]+\/)?[^/@]+)@(\d+\.\d+\.\d+)\/(.+)$/;
const write = process.argv.includes('--write');

// ---- npm packages, downloaded once each ----

const packages = new Map();

function readTar(buf) {
  const files = new Map();
  let longName = null;
  for (let off = 0; off + 512 <= buf.length;) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const str = (a, b) => header.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { // pax header: may carry a long path for the next entry
      const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }
    const prefix = str(345, 500);
    const name = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    longName = null;
    if (type === '0' || type === '\0') files.set(name.replace(/^[^/]+\//, ''), Buffer.from(body));
  }
  return files;
}

async function npmPackage(name, version) {
  const key = `${name}@${version}`;
  if (!packages.has(key)) {
    packages.set(key, (async () => {
      const base = name.split('/').pop();
      const url = `https://registry.npmjs.org/${name}/-/${base}-${version}.tgz`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return readTar(gunzipSync(Buffer.from(await res.arrayBuffer())));
    })());
  }
  return packages.get(key);
}

/** The bytes jsDelivr serves for a pinned /npm/ URL. */
async function cdnFile(url) {
  const m = CDN.exec(url);
  if (!m) throw new Error(`not a version-pinned jsDelivr /npm/ URL: ${url}`);
  const [, name, version, file] = m;
  const files = await npmPackage(name, version);
  if (!files.has(file)) throw new Error(`${url}: no such file in ${name}@${version} on npm`);
  return files.get(file);
}

const sri = (bytes) => 'sha384-' + createHash('sha384').update(bytes).digest('base64');

// ---- module graphs ----

// Static imports and re-exports at the start of a line, and dynamic import() of a string literal.
const IMPORT_RE = /^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*['"]([^'"]+)['"]|^[ \t]*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm;

function specifiers(code) {
  // Comments can mention imports; strip them first.
  const clean = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  return [...clean.matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? m[3]);
}

function resolveBare(spec, imports) {
  if (imports[spec]) return imports[spec];
  let best = null;
  for (const key of Object.keys(imports)) {
    if (key.endsWith('/') && spec.startsWith(key) && (!best || key.length > best.length)) best = key;
  }
  return best ? imports[best] + spec.slice(best.length) : null;
}

function resolve(spec, base, imports) {
  if (/^\.{0,2}\//.test(spec)) return new URL(spec, base).href;
  if (/^[a-z]+:/.test(spec)) return spec;
  const hit = resolveBare(spec, imports);
  if (!hit) throw new Error(`bare import '${spec}' (from ${base}) is not in the import map`);
  return hit;
}

async function pageIntegrity(pagePath, html, imports) {
  const pageUrl = pathToFileURL(path.join(ROOT, pagePath)).href;
  const seen = new Set();
  const integrity = {};
  const queue = [];
  const visit = (spec, base) => {
    const url = resolve(spec, base, imports);
    if (!seen.has(url)) { seen.add(url); queue.push(url); }
  };
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (!/type=["']module["']/.test(m[1])) continue;
    const src = /\bsrc=["']([^"']+)["']/.exec(m[1]);
    if (src) visit(new URL(src[1], pageUrl).href, pageUrl); // a URL, not a module specifier
    else for (const s of specifiers(m[2])) visit(s, pageUrl);
  }
  while (queue.length) {
    const url = queue.shift();
    let code;
    if (url.startsWith('file:')) {
      code = await readFile(fileURLToPath(url), 'utf8');
    } else {
      const bytes = await cdnFile(url);
      integrity[url] = sri(bytes);
      code = bytes.toString('utf8');
    }
    for (const s of specifiers(code)) visit(s, url);
  }
  return Object.fromEntries(Object.keys(integrity).sort().map((k) => [k, integrity[k]]));
}

// ---- pages and net.js ----

const IMPORTMAP_RE = /(<script type="importmap">\n)([\s\S]*?)(\n([ \t]*)<\/script>)/;

let stale = 0;

async function updatePage(pagePath) {
  const file = path.join(ROOT, pagePath);
  const html = await readFile(file, 'utf8');
  const m = IMPORTMAP_RE.exec(html);
  if (!m) throw new Error(`${pagePath}: no import map`);
  const map = JSON.parse(m[2]);
  const integrity = await pageIntegrity(pagePath, html, map.imports);
  if (JSON.stringify(integrity) === JSON.stringify(map.integrity ?? {})) {
    console.log(`${pagePath}: ${Object.keys(integrity).length} integrity hashes, all current`);
    return;
  }
  stale++;
  const indent = m[4] + '  ';
  const json = JSON.stringify({ imports: map.imports, integrity }, null, 2).replace(/^/gm, indent);
  if (write) {
    await writeFile(file, html.replace(IMPORTMAP_RE, (_, open, __, close) => open + json + close));
    console.log(`${pagePath}: wrote ${Object.keys(integrity).length} integrity hashes`);
  } else {
    console.log(`${pagePath}: integrity hashes are missing or out of date`);
  }
}

async function updateNet() {
  const file = path.join(ROOT, NET_JS);
  const code = await readFile(file, 'utf8');
  const src = /const PEERJS_SRC = '([^']+)';/.exec(code);
  const cur = /const PEERJS_INTEGRITY = '([^']*)';/.exec(code);
  if (!src || !cur) throw new Error(`${NET_JS}: PEERJS_SRC or PEERJS_INTEGRITY not found`);
  const hash = sri(await cdnFile(src[1]));
  if (hash === cur[1]) {
    console.log(`${NET_JS}: PeerJS integrity hash current`);
    return;
  }
  stale++;
  if (write) {
    await writeFile(file, code.replace(cur[0], `const PEERJS_INTEGRITY = '${hash}';`));
    console.log(`${NET_JS}: wrote PeerJS integrity hash`);
  } else {
    console.log(`${NET_JS}: PeerJS integrity hash is missing or out of date`);
  }
}

for (const page of PAGES) await updatePage(page);
await updateNet();
if (stale && !write) {
  console.log('Run `mise exec -- node tools/sri.mjs --write` to update them.');
  process.exit(1);
}
