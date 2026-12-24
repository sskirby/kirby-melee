// Films the small loops on the How to play screen (src/pictures/): a solar flare shutting a ship down, and a black
// hole's jets flinging one away. Run it again when those look different in the game, look at what it made, and commit it:
//
//   node tools/hazard-loops.ts
//
// It plays the real game, staged to be readable at the size of a stamp: no gravity, a plain sky and a bigger ship.
// Needs ffmpeg.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openKit } from './verify-kit.ts';

const OUT = fileURLToPath(new URL('../src/pictures/', import.meta.url));
const FPS = 15, SECONDS = 4.4;
/** Pixels across: twice what the screen shows it at. */
const WIDTH = 216;
/** How much bigger than life the ship is. */
const SHIP_SCALE = 1.7;
/** Each loop: the match (its seed gives the star or black hole its looks), where the ship starts, the way the hazard points as it starts, in radians, and the second to take the still at. */
const LOOPS = [
  { name: 'flare', body: 'star', seed: 11, shipY: -150, angle: 0, still: 2.2 },
  { name: 'jets', body: 'blackHole', seed: 7, shipY: -140, angle: -0.22, still: 2.3 },
] as const;

const kit = await openKit({ context: { viewport: { width: 600, height: 400 } } });
const scratch = mkdtempSync(path.join(tmpdir(), 'hazard-loops-'));
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);

for (const { name, body, seed, shipY, angle, still } of LOOPS) {
  await kit.page.evaluate((body) => {
    const { game } = window.kirbyMelee.config;
    window.allBodies ??= game.variety!.centralBodyTypes!;
    game.variety!.centralBodyTypes = window.allBodies.filter((t) => t.kind === body);
    game.asteroids.count = [0, 0];
    game.powerUps.enabled = false;
    game.centralBody.mass = 0.001;
  }, body);
  await kit.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed });
  await kit.play(2); // the big rings that point out the ships at the start close in
  await kit.page.evaluate(([y, angle]) => {
    const { ships, hazards, centralBody } = window.kirbyMelee.world!;
    Object.assign(hazards[0], { phase: 'warning', t: 2, duration: 3, angle });
    Object.assign(ships[0], { x: centralBody.r + 130, y, vx: 10, vy: 66, angle: Math.PI / 2 });
    Object.assign(ships[1], { x: -2000, y: 1200, vx: 0, vy: 0 });
  }, [shipY, angle] as const);
  for (let i = 0; i < SECONDS * FPS; i++) {
    const jpg = await kit.page.evaluate(([dt, scale]) => {
      const k = window.kirbyMelee, r = k.renderer, { composer } = r, drawPicture = composer.render;
      composer.render = () => {};
      try { k.tick(dt); } finally { composer.render = drawPicture; }
      const camera = { ...r.view }, ship = r.viewOf(k.world!.ships[0]).obj, size = ship.scale.x;
      Object.assign(r.view, { x: k.world!.centralBody.r + 150, y: 0, h: 380 });
      ship.scale.setScalar(size * scale);
      r.sky!.picture.visible = false;
      for (const g of r.sky!.galaxies) g.visible = false;
      k.tick(0);
      const url = r.gl.domElement.toDataURL('image/jpeg', 0.95);
      Object.assign(r.view, camera);
      ship.scale.setScalar(size);
      return url.slice(url.indexOf(',') + 1);
    }, [1 / FPS, SHIP_SCALE] as const);
    writeFileSync(path.join(scratch, `${name}-${String(i).padStart(3, '0')}.jpg`), Buffer.from(jpg, 'base64'));
  }
  const small = ['-vf', `scale=${WIDTH}:-2:flags=lanczos`, '-compression_level', '6'];
  ffmpeg('-framerate', String(FPS), '-i', path.join(scratch, `${name}-%03d.jpg`), ...small, '-c:v', 'libwebp_anim', '-q:v', '80', '-loop', '0', path.join(OUT, `${name}.webp`));
  ffmpeg('-i', path.join(scratch, `${name}-${String(Math.round(still * FPS)).padStart(3, '0')}.jpg`), ...small, '-c:v', 'libwebp', '-q:v', '85', path.join(OUT, `${name}-still.webp`));
}
rmSync(scratch, { recursive: true });
await kit.close();

declare global { interface Window { allBodies?: NonNullable<NonNullable<import('../src/types.ts').GameConfig['variety']>['centralBodyTypes']> } }
