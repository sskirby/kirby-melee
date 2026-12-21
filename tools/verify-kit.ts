// Plays the built game in a headless browser and takes stills and clips of it, for checking a
// change by eye (the /verify skill, .claude/skills/verify/SKILL.md, says how and when to use it).
//
// A check is a throwaway script in .verify/ (git-ignored) that imports this file:
//
//   const v = await openKit();
//   await v.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, false], seed: 5 });
//   await v.clip('fire', () => v.play(2, ['KeyF']));
//   await v.still('after');
//   await v.close();
//
// Time moves only in play(), in fixed steps, so a clip runs at real speed however slow the machine
// is. Drawing is done by the CPU, at roughly a quarter of a second a frame.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import type { BrowserContextOptions, Locator, Page } from '@playwright/test';
import { build, preview } from 'vite';
import { openGame } from '../e2e/fixtures.ts';
import type { TweakFiles } from '../src/types.ts';
import type { Game } from '../src/main.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Frames a second, drawn and filmed. */
const FPS = 30;
/** Pixels per CSS pixel in a still. Play and clips are drawn at 1, which is four times quicker. */
const STILL_SCALE = 2;

export interface KitOptions {
  /** A server to use (VERIFY_URL in the environment does the same). Without one, this checkout is built and served. */
  url?: string;
  /** Where stills and clips go (or VERIFY_OUT). */
  out?: string;
  /** Config tweaks, as in the browser tests: file -> the fields to change. */
  tweaks?: TweakFiles;
  /** The address's query, such as '?fps'. */
  query?: string;
  /** The browser window: its size, or a phone from Playwright's `devices`. */
  context?: BrowserContextOptions;
}

export interface StillOptions {
  /** Only this part of the page. */
  of?: Locator;
  /** Move the camera onto ship 0 or 1, showing this many arena units from top to bottom. */
  closeUp?: { ship: number; height: number };
}

/** Draws the world as it stands, `scale` pixels to a CSS pixel, without time passing. */
const draw = (page: Page, scale: number, closeUp?: StillOptions['closeUp']) => page.evaluate(([scale, closeUp]) => {
  const k = window.kirbyMelee, r = k.renderer;
  if (r.gl.getPixelRatio() !== scale) { r.gl.setPixelRatio(scale); r.resize(); }
  if (r.starMaterial) r.starMaterial.uniforms.pixelRatio.value = scale; // set when the sky is built, not by resize()
  if (!closeUp) { k.tick(0); return; }
  const { x, y } = k.world!.ships[closeUp.ship], was = { ...r.view };
  Object.assign(r.view, { x, y, h: closeUp.height });
  k.tick(0); // no time passes, so the camera stays where it was put
  Object.assign(r.view, was);
}, [scale, closeUp] as const);

export async function openKit({ url = process.env.VERIFY_URL, out = process.env.VERIFY_OUT ?? path.join(ROOT, '.verify/out'), tweaks, query, context }: KitOptions = {}) {
  mkdirSync(out, { recursive: true });
  let server: Awaited<ReturnType<typeof preview>> | undefined;
  if (!url) {
    await build({ root: ROOT, logLevel: 'warn' });
    server = await preview({ root: ROOT, preview: { port: 0, host: '127.0.0.1' } });
    url = server.resolvedUrls!.local[0];
  }
  // Software WebGL, so it draws the same with or without a GPU.
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, ...context, baseURL: url, deviceScaleFactor: STILL_SCALE })).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await openGame(page, { tweaks, query });
  await settle();

  let film: ((jpg: Buffer) => Promise<void>) | null = null;

  /** Wait for the sky and planet, which are made in workers, and let the sky fade in. */
  async function settle(): Promise<void> {
    await draw(page, 1); // asks for them
    await page.waitForFunction(() => window.kirbyMelee.renderer.texturesPending === 0, null, { timeout: 60_000 });
    // Straight to the renderer: the fade takes drawn time, and the match should not have begun.
    await page.evaluate(() => { const k = window.kirbyMelee; k.renderer.render(k.world, 1); });
  }

  const kit = {
    page,

    /** Start a match with these ships; the same seed gives the same arena and, between computers, the same fight. */
    async startMatch(match: NonNullable<Parameters<Game['startMatch']>[0]>): Promise<void> {
      await page.evaluate((m) => window.kirbyMelee.startMatch(m), match);
      await settle();
    },

    /**
     * Let time pass with these keys held (codes, as in config/controls.json). Outside a clip only the
     * last `drawn` seconds are drawn, enough for sparks and the camera to be right in the next still.
     */
    async play(seconds: number, hold: string[] = [], { drawn = 0.5 } = {}): Promise<void> {
      for (const key of hold) await page.keyboard.down(key);
      const frames = Math.round(seconds * FPS);
      const skipped = film ? 0 : Math.max(0, frames - Math.round(drawn * FPS));
      await page.evaluate(([n, dt]) => {
        const k = window.kirbyMelee;
        k.setRendering(false);
        // What happened unseen is dropped, or the next drawn frame would show all of it at once.
        for (let i = 0; i < n; i++) { k.tick(dt); k.world?.drainEvents(); }
        k.setRendering(true);
      }, [skipped, 1 / FPS]);
      for (let i = skipped; i < frames; i++) {
        await page.evaluate((dt) => window.kirbyMelee.tick(dt), 1 / FPS);
        await film?.(await page.screenshot({ type: 'jpeg', quality: 90, scale: 'css' }));
      }
      for (const key of hold) await page.keyboard.up(key);
    },

    /** Press and let go of a key, such as Escape to pause. */
    async press(key: string): Promise<void> {
      await page.keyboard.press(key);
      await kit.play(1 / FPS);
    },

    /** Save a picture of the page as it is now, HUD and menus included. */
    async still(name: string, { of, closeUp }: StillOptions = {}): Promise<void> {
      const file = path.join(out, `${name}.jpg`);
      await draw(page, STILL_SCALE, closeUp);
      await (of ?? page).screenshot({ path: file, type: 'jpeg', quality: 90 });
      await draw(page, 1);
      console.log(file);
    },

    /** Film everything `action` plays. */
    async clip(name: string, action: () => Promise<void>): Promise<void> {
      const file = path.join(out, `${name}.mp4`);
      const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
        '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] });
      const done = new Promise<void>((resolve, reject) => {
        ffmpeg.on('error', reject); // not installed
        ffmpeg.on('close', (code) => (code ? reject(new Error(`ffmpeg failed (${code})`)) : resolve()));
      });
      done.catch(() => {}); // thrown below, by whichever await meets it first
      ffmpeg.stdin.on('error', () => {}); // ffmpeg stopped early: `done` says why
      film = async (jpg) => { if (!ffmpeg.stdin.write(jpg)) await Promise.race([new Promise((r) => ffmpeg.stdin.once('drain', r)), done]); };
      try { await action(); } finally { film = null; ffmpeg.stdin.end(); }
      await done;
      console.log(file);
    },

    /** Close the browser. Fails if the page reported any error on the way. */
    async close(): Promise<void> {
      await browser.close();
      await server?.close();
      if (errors.length) throw new Error(`the page reported errors:\n${errors.join('\n')}`);
    },
  };
  return kit;
}
