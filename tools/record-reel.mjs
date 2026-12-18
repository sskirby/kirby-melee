#!/usr/bin/env node
// Records a demo reel of real AI-vs-AI matches running in the actual game page,
// frame by frame at a steady rate, and encodes it with ffmpeg.
//
//   node tools/record-reel.mjs [out.mp4]
//
// Needs Playwright (with a Chromium) and ffmpeg on the PATH. The game is driven
// with fixed time steps, so the video plays at real speed however slow the
// machine is. Seeds make each match repeatable.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? 'kirby-melee-reel.mp4');
const FPS = 30;
const SIZE = { width: 1280, height: 720 };
const MAX_MATCH_SECONDS = 30;
const AFTER_END_SECONDS = 1.2;

// Matchups picked to show off different abilities. Seeds were chosen with
// tools/simulate-style headless runs so the fights are decisive and not too long.
const MATCHES = [
  { ships: ['talon_interceptor', 'kharr_raptor'], seed: 3, caption: 'Seeker torpedoes vs. a cloaking raptor' },
  { ships: ['dominion_wedge', 'starwing_brawler'], seed: 2, caption: 'Tractor beam and broadsides vs. a nimble brawler' },
  { ships: ['umbral_weaver', 'veiled_crescent'], seed: 6, caption: 'Sweeping beams and phase shifts vs. a charged neutron lance' },
  { ships: ['bastion_carrier', 'mire_leech'], seed: 2, caption: 'Strike fighters and flak vs. crew-stealing tendrils and spore mines' },
  { ships: ['shard_lattice', 'chrome_raider'], seed: 5, caption: 'Burst crystals and leech drones vs. a jump-drive raider' },
  { ships: ['concord_explorer', 'iron_swarm'], seed: 4, caption: 'Deflector pulse vs. afterburners' },
];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (p !== root && !p.startsWith(root + path.sep)) throw new Error('outside root');
    const file = p.endsWith('/') ? path.join(p, 'index.html') : p;
    const body = await readFile(file); // before the headers, so a missing file is a clean 404
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/`;

const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'medium', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
const ffmpegDone = new Promise((r) => ffmpeg.on('close', r));

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
// Optional: serve three.js from a local copy of the npm package instead of the CDN (offline machines).
if (process.env.THREE_PACKAGE_DIR) {
  await page.route('https://cdn.jsdelivr.net/npm/three@*/**', async (route) => {
    const rel = new URL(route.request().url()).pathname.replace(/^\/npm\/three@[^/]+\//, '');
    route.fulfill({ body: await readFile(path.join(process.env.THREE_PACKAGE_DIR, rel)), contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
  });
}
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(url);
await page.waitForFunction(() => window.kirbyMelee);
await page.evaluate(() => {
  window.kirbyMelee.setManual(true);
  const cap = document.createElement('div');
  cap.id = 'reel-caption';
  cap.style.cssText = 'position:absolute;left:50%;bottom:28px;transform:translateX(-50%);padding:10px 20px;border-radius:8px;background:rgba(5,10,20,.75);border:1px solid #263050;font-size:20px;text-align:center;transition:opacity .4s;white-space:nowrap';
  document.querySelector('#stage').appendChild(cap);
});

let frames = 0;
async function frame(dt = 1 / FPS) {
  await page.evaluate((d) => window.kirbyMelee.tick(d), dt);
  const jpg = await page.screenshot({ type: 'jpeg', quality: 88 });
  if (!ffmpeg.stdin.write(jpg)) await new Promise((r) => ffmpeg.stdin.once('drain', r));
  frames++;
}
const caption = (html, show = true) => page.evaluate(([h, s]) => {
  const c = document.querySelector('#reel-caption');
  if (h !== null) c.innerHTML = h;
  c.style.opacity = s ? 1 : 0;
}, [html, show]);

// Title: the menu, with the AI demo fight playing behind it.
await caption(null, false);
for (let i = 0; i < FPS * 3; i++) await frame();

for (const [n, m] of MATCHES.entries()) {
  const names = await page.evaluate((ids) => ids.map((id) => window.kirbyMelee.shipById(id).name), m.ships);
  await page.evaluate((mm) => window.kirbyMelee.startMatch({ ships: mm.ships, humans: [false, false], seed: mm.seed }), m);
  await caption(`<b style="color:#4fd1ff">${names[0]}</b> vs <b style="color:#ff7a59">${names[1]}</b><br><span style="font-size:15px;opacity:.75">${m.caption}</span>`);
  let t = 0, endAt = null;
  for (;;) {
    await frame();
    t += 1 / FPS;
    if (t > 3.5) await caption(null, false);
    const state = await page.evaluate(() => ({ over: window.kirbyMelee.world.over, alive: window.kirbyMelee.world.ships.filter((s) => s.alive).length }));
    if (endAt === null && state.alive < 2) endAt = t + 2.2; // let the explosion play out
    if ((endAt !== null && t >= endAt) || state.over || t > MAX_MATCH_SECONDS) {
      if (state.over || endAt !== null) for (let i = 0; i < FPS * AFTER_END_SECONDS; i++) await frame();
      break;
    }
  }
  console.log(`match ${n + 1}/${MATCHES.length}: ${m.ships.join(' vs ')} (${t.toFixed(1)}s)`);
}

ffmpeg.stdin.end();
await ffmpegDone;
await browser.close();
server.close();
console.log(`wrote ${out}: ${frames} frames, ${(frames / FPS).toFixed(1)}s`);
