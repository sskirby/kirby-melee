#!/usr/bin/env node
// Draw the PNG copies of public/icon.svg, for browsers that won't show an SVG
// tab icon (some Safari versions) and for iOS home screens (apple-touch-icon).
//
//   node tools/make-icons.ts
//
// Run it after changing icon.svg, and bump the ?v= on the icon links in index.html so
// browsers that cached the old icon fetch the new one.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
// The tab icon keeps the SVG's rounded corners. The home-screen ones are
// square and filled to the edge: iOS and Android round them themselves.
const ICONS = [
  { name: 'icon-32.png', size: 32, background: 'transparent' },
  { name: 'icon-180.png', size: 180, background: '#050a14' },
  { name: 'icon-512.png', size: 512, background: '#050a14' },
];

const svg = readFileSync(PUBLIC + 'icon.svg', 'utf8');
const browser = await chromium.launch();
try {
  for (const { name, size, background } of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>html,body{margin:0;background:${background}}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    writeFileSync(PUBLIC + name, await page.screenshot({ omitBackground: background === 'transparent' }));
    await page.close();
    console.log(`public/${name}`);
  }
} finally {
  await browser.close();
}
