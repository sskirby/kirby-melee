// Ship-aura ability looks (src/fx/auras.ts): each ability builds its own effect
// in the real renderer, the shaders compile, and one-off effects clean up after themselves.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Tiny: these tests check what gets built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

/** Ability name -> what should show on or around the ship shortly after it fires. */
const CASES: [string, { layer?: string; transients?: boolean }][] = [
  ['Ramming Prow', { layer: 'ram' }],
  ['Afterburner', { layer: 'burn' }],
  ['Holo-field', { layer: 'holo' }],
  ['Gravitic Halt', { layer: 'halt' }],
  ['Jump Drive', { layer: 'jump' }],
  ['Fold Space', { layer: 'fold' }],
  ['Quantum Shielding', { layer: 'shield' }],
  ['Cloak', { layer: 'cloak', transients: true }],
  ['Rewind', { transients: true }],
  ['Phase Shift', { transients: true }],
  ['Strong-Interaction Dive', { transients: true }],
  ['Vector Pivot', { transients: true }],
  ['Variable Transform', { transients: true }],
  ['Improbability Drive', { transients: true }],
];

// Four groups, so the workers share them without each paying for a page load per ability.
const GROUPS = [0, 1, 2, 3].map((g) => CASES.filter((_, i) => i % 4 === g));

for (const group of GROUPS) {
  test(`${group.map(([name]) => name).join(', ')}: each draws its own look and cleans up`, async ({ page }) => {
    await openGame(page);
    for (const [name, want] of group) await check(page, name, want);
  });
}

async function check(page: Page, name: string, want: (typeof CASES)[number][1]): Promise<void> {
  await test.step(name, async () => {
    const seen = await page.evaluate((name) => {
      const k = window.kirbyMelee;
      const cfg = k.config.ships.find((s) => s.primary?.name === name || s.secondary?.name === name)!;
      const enemy = k.config.ships.find((s) => s.id !== cfg.id)!;
      k.startMatch({ ships: [cfg.id, enemy.id], humans: [true, true], seed: 2 });
      k.setRendering(true);
      for (let i = 0; i < 4; i++) k.tick(1 / 10); // a little history for a rewind
      const s = k.world!.ships[0];
      s.energy = s.cfg.energy.max;
      k.world!.useAbility(s, cfg.primary?.name === name ? 'primary' : 'secondary');
      for (let i = 0; i < 3; i++) k.tick(1 / 20);
      const fx = k.renderer.abilityFx;
      const layers = [...(fx.auras.get(s.id)?.layers ?? [])].filter(([, l]) => l.obj.visible).map(([key]) => key);
      return { layers, transients: fx.transients.length, halo: (k.renderer.meshes.get(s.id) as unknown as { model: { halo: { visible: boolean } } }).model.halo.visible };
    }, name);
    if (want.layer) expect(seen.layers, name).toContain(want.layer);
    if (want.transients) expect(seen.transients, name).toBeGreaterThan(0);
    expect(seen.halo, 'falls back to the plain halo ring').toBe(false);
    // One-off effects run out and are removed.
    const left = await page.evaluate(() => {
      const k = window.kirbyMelee;
      for (let i = 0; i < 4; i++) k.tick(0.5);
      return k.renderer.abilityFx.transients.length;
    });
    expect(left, name).toBe(0);
  });
}

// Status effects: reversed controls (Point-of-View Gun), freeze (Flash Rifle), shutdown (Shutdown Field).
for (const kind of ['invert', 'freeze', 'shutdown'] as const) {
  test(`${kind} status draws its own look, not the plain halo ring`, async ({ page }) => {
    await openGame(page);
    const seen = await page.evaluate((kind) => {
      const k = window.kirbyMelee;
      const ids = k.config.ships.map((s) => s.id);
      k.startMatch({ ships: [ids[0], ids[1]], humans: [true, true], seed: 2 });
      k.setRendering(true);
      const s = k.world!.ships[1];
      s.status[kind] = 2.5;
      k.tick(1 / 20);
      const look = () => ({
        drawn: !!k.renderer.abilityFx.auras.get(s.id)?.layers.get(kind)?.obj.visible,
        halo: (k.renderer.meshes.get(s.id) as unknown as { model: { halo: { visible: boolean } } }).model.halo.visible,
      });
      const during = look();
      for (let i = 0; i < 70; i++) k.tick(1 / 20); // runs out, then the look fades
      return { during, after: look() };
    }, kind);
    expect(seen.during).toEqual({ drawn: true, halo: false });
    expect(seen.after).toEqual({ drawn: false, halo: false });
  });
}
