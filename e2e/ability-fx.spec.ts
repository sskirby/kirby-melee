// Ship-aura ability looks (src/fx/auras.ts): each ability builds its own effect
// in the real renderer, the shaders compile, and one-off effects clean up after themselves.
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Tiny: these tests check what gets built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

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
      return { layers, transients: fx.transients.length, halo: (k.renderer.views.get(s.id) as unknown as { model: { halo: { visible: boolean } } }).model.halo.visible };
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
        halo: (k.renderer.views.get(s.id) as unknown as { model: { halo: { visible: boolean } } }).model.halo.visible,
      });
      const during = look();
      for (let i = 0; i < 70; i++) k.tick(1 / 20); // runs out, then the look fades
      return { during, after: look() };
    }, kind);
    expect(seen.during).toEqual({ drawn: true, halo: false });
    expect(seen.after).toEqual({ drawn: false, halo: false });
  });
}

/** Whether each blink was drawn in its own look (not the plain flash), and how many effects it left. */
const watchBlinks = (page: Page) => page.evaluate(() => {
  const w = window as Window & { __blinks?: { drawn: boolean; by: string; effects: number }[] };
  const fx = window.kirbyMelee.renderer.abilityFx;
  w.__blinks = [];
  const blink = fx.blink.bind(fx);
  fx.blink = (e, world) => {
    const before = fx.transients.length, drawn = blink(e, world);
    w.__blinks!.push({ drawn, by: e.by.type, effects: fx.transients.length - before });
    return drawn;
  };
});
const blinks = (page: Page) => page.evaluate(() => (window as Window & { __blinks?: unknown[] }).__blinks);

test('a jump draws its burst even when the ship is firing as it lands', async ({ page }) => {
  await openGame(page);
  await watchBlinks(page);
  const flash = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['chrome_raider', 'bastion_carrier'], humans: [true, true], seed: 2 });
    const none = { thrust: false, left: false, right: false, primary: false, secondary: false };
    k.keys.player = (h: number) => (h === 0 ? { ...none, primary: true } : none);
    k.setRendering(true);
    k.tick(1 / 60);
    const s = k.world!.ships[0];
    s.energy = s.cfg.energy.max;
    k.world!.useAbility(s, 'secondary');
    s.cd.primary = s.spool!.t; // (the held trigger's next shot falls on the step the jump lands)
    k.setRendering(false);
    // Frames up to the landing, which is the one drawn.
    while (s.spool && s.spool.t > 1.5 / 60) k.tick(1 / 60);
    k.setRendering(true);
    let shots = 0;
    k.world!.onEvent = (e) => { if (e.type === 'ability' && e.slot === 'primary' && e.id === s.id) shots++; };
    for (let i = 0; i < 3 && s.spool; i++) k.tick(1 / 60);
    return { shots, look: k.renderer.abilityFx.auras.get(s.id)?.shell?.look };
  });
  expect(flash, 'it fired in the frame it landed, and its hull flashed').toEqual({ shots: 1, look: 'shell' });
  expect(await blinks(page)).toEqual([{ drawn: true, by: 'teleport', effects: 2 }]);
});

test('a drone named like something every object has is drawn as a fighter', async ({ page }) => {
  await openGame(page);
  const drones = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['bastion_carrier', 'talon_interceptor'], humans: [true, true], seed: 2 });
    const s = k.world!.ships[0];
    Object.assign(s.cfg.secondary!, { drone: 'constructor' });
    k.world!.useAbility(s, 'secondary');
    k.setRendering(true);
    k.tick(1 / 60);
    return k.world!.drones.map((d) => d.type as string);
  });
  expect(drones).toEqual(['constructor', 'constructor']);
});

test('an improbable swap draws a rainbow burst where each ship was and is', async ({ page }) => {
  await openGame(page);
  await watchBlinks(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    Object.assign(k.ship('golden_improbability').secondary!, { effects: [{ kind: 'swap', weight: 1 }] });
    k.startMatch({ ships: ['golden_improbability', 'bastion_carrier'], humans: [true, true], seed: 2 });
    k.setRendering(true);
    k.tick(1 / 60);
    const s = k.world!.ships[0];
    s.energy = s.cfg.energy.max;
    k.world!.useAbility(s, 'secondary');
    k.tick(1 / 60);
  });
  expect(await blinks(page)).toEqual([1, 2].map(() => ({ drawn: true, by: 'improbability', effects: 2 })));
});
