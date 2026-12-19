#!/usr/bin/env node
// Draw the PNG icons: the tab icon from public/icon.svg, for browsers that
// won't show an SVG one (some Safari versions), and the home-screen and
// splash-screen icons from public/icon-large.svg, the same picture with more
// detail (apple-touch-icon on iOS, the manifest's icons on Android).
//
//   node tools/make-icons.ts
//
// Run it after changing either SVG, and bump the ?v= on the icon links in index.html so
// browsers that cached the old icon fetch the new one.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
// The tab icon keeps icon.svg's rounded corners. icon-large.svg is square and
// filled to the edge: iOS and Android round the home-screen icons themselves.
const ICONS = [
  { name: 'icon-32.png', size: 32, svg: 'icon.svg' },
  { name: 'icon-180.png', size: 180, svg: 'icon-large.svg' },
  { name: 'icon-192.png', size: 192, svg: 'icon-large.svg' },
  { name: 'icon-512.png', size: 512, svg: 'icon-large.svg' },
];

const browser = await chromium.launch();
try {
  for (const { name, size, svg } of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${readFileSync(PUBLIC + svg, 'utf8')}`,
    );
    writeFileSync(PUBLIC + name, await page.screenshot({ omitBackground: true }));
    await page.close();
    console.log(`public/${name}`);
  }
} finally {
  await browser.close();
}
