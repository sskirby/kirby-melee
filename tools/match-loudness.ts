#!/usr/bin/env node
// Match the loudness of every option in tools/sound-options.json to the
// sound it would replace, by scaling its layer volumes.
//
//   node tools/match-loudness.ts
//
// Loudness is the loudest 100 ms (as on the sound boards), rendered offline in
// Chromium through the game's own synth. The master compressor makes volume
// and loudness not quite proportional, so it measures and scales a few times.
// Options for new sounds aim at a related sound's level (TARGETS).

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILE = `${ROOT}tools/sound-options.json`;
/** New sounds: [the sound whose level to aim at, dB relative to it]. */
const TARGETS: Record<string, [string, number]> = {
  hitKinetic: ['hit', 0],
  hitBeam: ['hit', -5],
  impactKinetic: ['impact', 0],
  flameRoar: ['projectorHum', 0],
  flameIgnite: ['flame', 4],
  afterburner: ['boost', 2],
};
const PASSES = 3;

type Voice = { volume?: number; layers?: Voice[]; sequence?: Voice[] };
type Options = { options: Record<string, Record<string, Voice>> };

function scale(r: Voice, k: number): void {
  for (const v of [r, ...(r.layers ?? []), ...(r.sequence ?? [])]) {
    if (v.volume !== undefined) v.volume = Number((v.volume * k).toPrecision(3));
  }
}

/** The options file as written by hand: one layer per line. */
function format(data: Options & Record<string, unknown>): string {
  const line = (v: unknown) => JSON.stringify(v).replace(/":/g, '": ').replace(/,(?=["\d-])/g, ', ');
  const out: string[] = ['{'];
  for (const [k, v] of Object.entries(data)) {
    if (k === 'styles') {
      const styles = Object.entries(v as object).map(([l, st]) => `    ${JSON.stringify(l)}: ${line(st)}`);
      out.push(`  "styles": {\n${styles.join(',\n')}\n  },`);
      continue;
    }
    if (k !== 'options') { out.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`); continue; }
    out.push('  "options": {');
    const names = Object.entries(data.options);
    names.forEach(([name, opts], i) => {
      out.push(`    ${JSON.stringify(name)}: {`);
      const letters = Object.entries(opts);
      letters.forEach(([l, r], j) => {
        const { layers, sequence, ...rest } = r as Voice & Record<string, unknown>;
        const list = layers ?? sequence;
        const key = layers ? 'layers' : 'sequence';
        const head = line(rest).slice(1, -1);
        out.push(`      ${JSON.stringify(l)}: {${head}${head ? ', ' : ''}${JSON.stringify(key)}: [`);
        list!.forEach((v, n) => out.push(`        ${line(v)}${n < list!.length - 1 ? ',' : ''}`));
        out.push(`      ]}${j < letters.length - 1 ? ',' : ''}`);
      });
      out.push(`    }${i < names.length - 1 ? ',' : ''}`);
    });
    out.push('  }');
  }
  return `${out.join('\n')}\n}\n`;
}

const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls!.local[0];
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
try {
  const page = await browser.newPage();
  for (let pass = 1; pass <= PASSES; pass++) {
    await page.goto(`${url}tools/sound-review.html`);
    await page.waitForFunction(() => 'soundReview' in window);
    const levels: Record<string, number> = await page.evaluate(() => (window as any).soundReview.levels());
    const data = JSON.parse(readFileSync(FILE, 'utf8'));
    let worst = 0;
    for (const [name, opts] of Object.entries(data.options as Options['options'])) {
      const [ref, db] = TARGETS[name] ?? [name, 0];
      const target = levels[ref] * 10 ** (db / 20);
      for (const [l, r] of Object.entries(opts)) {
        const got = levels[`${name}~${l}`];
        if (!got || !target) continue;
        worst = Math.max(worst, Math.abs(20 * Math.log10(got / target)));
        scale(r, target / got);
      }
    }
    writeFileSync(FILE, format(data));
    console.log(`pass ${pass}: furthest option was ${worst.toFixed(1)} dB off`);
  }
} finally {
  await browser.close();
  await server.close();
}
