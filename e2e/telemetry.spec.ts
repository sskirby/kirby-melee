// Visitor counting (src/telemetry.ts): off in tests unless ?telemetry turns it on.
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import { readFile } from 'node:fs/promises';

test('counts the page view and each match started, only when reporting is on', async ({ page }) => {
  const hits: URL[] = [];
  await page.route('https://*.goatcounter.com/**', (route) => {
    hits.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });

  await openGame(page);
  await page.evaluate(() => { window.kirbyMelee.setRendering(false); window.kirbyMelee.startMatch(); });
  expect(hits, 'a browser test is not a visitor').toEqual([]);

  await openGame(page, { query: '?telemetry' });
  await expect.poll(() => hits.length).toBe(1);
  expect(hits[0].searchParams.get('p')).toBe('/');
  expect(hits[0].searchParams.get('e')).toBeNull();
  expect(hits[0].searchParams.get('b'), 'a test browser says so, and GoatCounter leaves it out').toBe('153');

  await page.evaluate(() => { window.kirbyMelee.setRendering(false); window.kirbyMelee.startMatch(); });
  await expect.poll(() => hits.length).toBe(2);
  expect(hits[1].searchParams.get('p')).toBe('match/duel/vs-ai');
  expect(hits[1].searchParams.get('e')).toBe('true');
});

test('reports each finished duel to Sentry: ships, crew at start and end, winner', async ({ page }) => {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], skills: ['normal', 'easy'], seed: 1 });
    const loser = k.world!.ships[1];
    // Player 2's ship is destroyed. (Setting crew to 0 only killed it when something
    // happened to hit it soon after, which depended on where the match's asteroids were.)
    k.world!.damageShip(loser, loser.crew);
    for (let i = 0; i < 600 && !k.world!.over; i++) k.tick(1 / 60);
  });
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('over');
  const [a, b] = await page.evaluate(() => window.kirbyMelee.config.ships.slice(0, 2).map((s) => s.id));
  await expect.poll(() => bodies.find((x) => x.includes(`duel ${a} vs ${b}`)) ?? '', { timeout: 15000 }).not.toBe('');
  const log = JSON.parse(bodies.find((x) => x.includes(`duel ${a} vs ${b}`))!.split('\n')[2]).items[0];
  const attr = (k: string) => log.attributes[k]?.value;
  expect([attr('ship_1'), attr('ship_2')]).toEqual([a, b]);
  expect([attr('crew_start_1'), attr('crew_start_2')]).toEqual([100, 100]);
  expect(attr('crew_end_2')).toBe(0);
  expect(attr('winner')).toBe(a);
  expect([attr('pilot_1'), attr('pilot_2'), attr('winner_pilot')]).toEqual(['human', 'ai-easy', 'human']);
  expect(attr('tweaked')).toBe('no');
});

test('a fight of the gauntlet is told apart from a duel, with the upgrades of the ship', async ({ page }) => {
  const bodies: string[] = [], hits: string[] = [];
  await page.route('https://*.goatcounter.com/**', (route) => {
    hits.push(new URL(route.request().url()).searchParams.get('p')!);
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  const upgrade = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.setHuman(1, true); // of the duel, who has no part in this
    k.setMode('gauntlet');
    k.startMatch({ seed: 1 });
    const run = k.gauntlet!;
    k.endGauntletFight(run, { crew: [run.ship.crew, 0] } as never);
    k.chooseOffer(0);
    const [me] = k.world!.ships;
    k.world!.damageShip(me, 999);
    for (let i = 0; i < 600 && !k.world!.over; i++) k.tick(1 / 60);
    return run.upgrades[0].id;
  });
  await expect.poll(() => bodies.some((x) => x.includes('gauntlet_fight')), { timeout: 15000 }).toBe(true);
  const { attributes } = bodies.flatMap((x) => x.split('\n')).filter((l) => l.includes('gauntlet_fight')).flatMap((l) => JSON.parse(l).items)[0];
  expect([attributes.mode.value, attributes.gauntlet_fight.value, attributes.upgrades.value]).toEqual(['gauntlet', '2', upgrade]);
  expect(hits).toContain('match/gauntlet/vs-ai');
});

test.describe('a player with a ship of their own', () => {
  test.use({ allowedErrors: /test error of/ });

  test('says when a fight was tweaked, and does not send the names of the player\'s own ships', async ({ page }) => {
    const bodies: string[] = [];
    await page.route('https://*.sentry.io/**', (route) => {
      bodies.push(route.request().postData() ?? '');
      return route.fulfill({ status: 200, body: '{}' });
    });
    const mine = JSON.parse(await readFile('config/ships/talon_interceptor.json', 'utf8')), list = JSON.parse(await readFile('config/ships/index.json', 'utf8'));
    const tweaks = { 'config/ships/my_secret_ship.json': { ...mine, id: 'my_secret_ship' }, 'config/ships/index.json': { ships: [...list.ships, 'my_secret_ship'] } };
    await openGame(page, { query: '?telemetry', tweaks });
    await page.waitForFunction(() => '__SENTRY__' in window);
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      k.startMatch({ ships: ['my_secret_ship', 'talon_interceptor'], humans: [true, true], seed: 1 });
      for (let i = 0; i < 40; i++) k.matchStats!.frame(16);
      k.world!.damageShip(k.world!.ships[1], k.world!.ships[1].crew);
      for (let i = 0; i < 600 && !k.world!.over; i++) k.tick(1 / 60);
      k.endTracking('finished');
    });
    await expect.poll(() => bodies.some((x) => x.includes('duel custom vs talon_interceptor')) && bodies.some((x) => x.includes('match.fps')), { timeout: 15000 }).toBe(true);
    const items = bodies.flatMap((x) => x.split('\n')).filter((l) => l.includes('"items"')).flatMap((l) => JSON.parse(l).items);
    const duel = items.find((i) => i.body === 'duel custom vs talon_interceptor'), fps = items.find((i) => i.name === 'match.fps');
    expect([duel.attributes.tweaked.value, duel.attributes.winner.value]).toEqual(['yes', 'custom']);
    expect([fps.attributes.tweaked.value, fps.attributes.ships.value]).toEqual(['yes', 'custom vs talon_interceptor']);
    // Nor does an error send them along with what led up to it: clicks and requests in the config editor.
    await page.evaluate(() => window.kirbyMelee.showMenu());
    await page.click('#btn-tweaks');
    await page.locator('#tweaks .files button[title^="config/ships/my_secret_ship.json"]').click();
    await page.locator('#tweaks textarea').click();
    await page.keyboard.type(' ');
    await page.evaluate(() => setTimeout(() => { throw new Error('test error of config/ships/my_secret_ship.json'); }));
    await expect.poll(() => errorsSent(bodies), { timeout: 15000 }).toContain('test error of config/ships/custom.json');
    expect(bodies.join('\n')).toContain('aria-label');
    expect(bodies.join('\n')).not.toContain('my_secret_ship');
  });
});

test('online, the config in use says whether a fight is tweaked, whatever is saved meanwhile', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(async () => {
    const k = window.kirbyMelee, own = { 'config/game.json': { combat: { repeatsPerSecond: 5 } } };
    k.setRendering(false);
    k.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as Parameters<typeof k.connectOnline>[0], 1, 'TEST');
    const said = [k.fightTweaked];
    // A save of the guest's own that lands now is for later.
    await k.applyTweaks(own);
    said.push(k.fightTweaked);
    const notes: (string | undefined)[] = [];
    for (const files of [own, { 'config/controls.json': { mute: 'KeyN' } }]) {
      k.online!.playWith(structuredClone(k.config), 'hash', files, false);
      said.push(k.fightTweaked);
      notes.push(document.querySelector('#tweaks-note')?.textContent ?? undefined);
    }
    k.leaveOnline({ quiet: true });
    return { notes, said: [...said, k.fightTweaked] };
  });
  expect(seen.said).toEqual(['no', 'no', 'yes', 'no', 'yes']);
  expect(seen.notes).toEqual(["Playing with the host's config tweaks for this game.", "Playing with the host's config (no tweaks)."]);
});

test('counts online games that go over a limit, in what they ask of the page or in time, once each', async ({ page }) => {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  const ships = await page.evaluate(() => {
    const k = window.kirbyMelee, ships = k.config.ships.slice(0, 2).map((s) => s.id);
    k.setRendering(false);
    const match = () => {
      k.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as Parameters<typeof k.connectOnline>[0], 1, 'TEST');
      k.online!.beginMatch({ seed: 1, mode: 'duel', ships, teams: null, hazards: 'normal', delayTicks: 6, hashEvery: 60, tune: { adaptiveDelay: false, minInputDelayMs: 50, maxInputDelayMs: 300, delayMarginMs: 30, delayWindowSeconds: 10 } });
    };
    // Too much in the world. Without tweaks, and then with.
    match();
    k.tweaksInUse = 0;
    k.world!.theme.asteroidCount = 1e9;
    k.tick(1 / 60);
    // A world that takes too long to catch up from.
    match();
    k.tweaksInUse = 1;
    const lock = k.online!.lock!;
    k.tick(1 / 60);
    const s = saved();
    k.world!.step = () => {}; // (its ships are empty, and it is the catching up that counts here)
    lock.resyncLeft = -1e9;
    lock.awaitingSnapshot = true;
    k.online!.receive({ type: 'snap', n: 0, s, p: false });
    return ships;
    function saved() {
      const w = k.world!;
      return { ships: w.ships.map((x) => ({ id: x.id, player: x.player })), projectiles: [], drones: [], asteroids: [], wells: [], zones: [], walls: [], hazards: [], powerUps: [], asteroidRespawnTimers: [], orphans: [], winner: null };
    }
  });
  expect(await page.evaluate(() => !!window.kirbyMelee.online)).toBe(false);
  const name = 'match.online.over_limit';
  const metrics = () => bodies.flatMap((x) => x.split('\n')).filter((l) => l.includes(name)).flatMap((l) => JSON.parse(l).items).filter((i) => i.name === name);
  await expect.poll(() => metrics().length, { timeout: 15000 }).toBe(2);
  const attrs = metrics().map((m) => ['limit', 'role', 'kind', 'mode', 'tweaked'].map((k) => m.attributes[k]?.value));
  expect(attrs).toEqual([['things', 'join', 'play', 'duel', 'no'], ['time', 'join', 'play', 'duel', 'yes']]);
  expect(JSON.stringify(metrics()[0].attributes)).toContain(ships[0]);
});

test('on the live site, a test browser\'s reports are filed apart from the players\'', async ({ page, baseURL }) => {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  // This build, at the live site's address.
  await page.route('https://sskirby.github.io/**', async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace('https://sskirby.github.io/', baseURL!) }) }));
  await page.goto('https://sskirby.github.io/?telemetry');
  await page.waitForFunction(() => '__SENTRY__' in window);
  await expect.poll(() => bodies.join('\n'), { timeout: 15000 }).toContain('live-check');
  expect(bodies.join('\n')).not.toContain('"production"');
});

/** The error messages in what was sent to Sentry: one per error event (envelope lines: header, then item header + payload pairs). */
function errorsSent(bodies: string[]): string[] {
  const out: string[] = [];
  for (const body of bodies) {
    const lines = body.split('\n');
    for (let i = 1; i + 1 < lines.length; i += 2) {
      if (JSON.parse(lines[i]).type !== 'event') continue;
      for (const ex of JSON.parse(lines[i + 1]).exception?.values ?? []) out.push(ex.value);
    }
  }
  return out;
}

// Sentry's library arrives after the menu (so the first paint doesn't wait
// for it). Errors in between must still reach Sentry, once each.
test.describe('errors before error reporting has loaded', () => {
  test.use({ allowedErrors: /test (error|rejection)$/ });

  test('are kept and sent once it has, and later errors are sent once too', async ({ page }) => {
    const bodies: string[] = [];
    await page.route('https://*.sentry.io/**', (route) => {
      bodies.push(route.request().postData() ?? '');
      return route.fulfill({ status: 200, body: '{}' });
    });
    // Hold back every script but the game's own until we say so: that is Sentry.
    let release!: () => void;
    const released = new Promise<void>((r) => { release = r; });
    await page.route(/\/assets\/(?!index-|texture-worker)[\w-]+\.js$/, async (route) => { await released; await route.continue(); });

    await openGame(page, { query: '?telemetry' });
    await page.evaluate(() => {
      setTimeout(() => { throw new Error('early test error'); });
      void Promise.reject(new Error('early test rejection'));
    });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => '__SENTRY__' in window), 'Sentry is still held back').toBe(false);
    expect(bodies.join()).not.toContain('early');

    release();
    await page.waitForFunction(() => '__SENTRY__' in window);
    await page.evaluate(() => setTimeout(() => { throw new Error('late test error'); }));
    const sent = (text: string) => errorsSent(bodies).filter((m) => m === text).length;
    await expect.poll(() => [sent('early test error'), sent('early test rejection'), sent('late test error')], { timeout: 15000 }).toEqual([1, 1, 1]);
    await page.waitForTimeout(1000); // and no second copy follows
    expect([sent('early test error'), sent('early test rejection'), sent('late test error')]).toEqual([1, 1, 1]);
  });
});

test('a config file that fails to load is reported', async ({ page }) => {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await page.route('**/config/game.json', (route) => route.fulfill({ status: 404, body: '' }));
  await openGame(page, { query: '?telemetry', wait: false });
  await expect.poll(() => bodies.some((b) => b.includes('game.json')), { timeout: 15000 }).toBe(true);
});

test.describe('an error while the game starts, after the config has loaded', () => {
  test.use({ allowedErrors: /startup test error$/ });

  test('loads error reporting and is sent, though the menu never comes up', async ({ page }) => {
    const bodies: string[] = [];
    await page.route('https://*.sentry.io/**', (route) => {
      bodies.push(route.request().postData() ?? '');
      return route.fulfill({ status: 200, body: '{}' });
    });
    // boot() waits for a frame before starting the game: make that throw.
    await page.addInitScript(() => { window.requestAnimationFrame = () => { throw new Error('startup test error'); }; });
    await openGame(page, { query: '?telemetry', wait: false });
    await expect.poll(() => bodies.some((b) => b.includes('startup test error')), { timeout: 15000 }).toBe(true);
    await expect(page.locator('#fatal pre')).toHaveText('startup test error');
    await expect(page.locator('#fatal button')).toHaveText(['Reload']); // no tweaks to blame
  });
});

test('opening an invite link sends its room code to neither GoatCounter nor Sentry', async ({ page, baseURL }) => {
  const sent: string[] = [], bodies: string[] = [];
  await page.route(/^https:\/\/([\w-]+\.)*(goatcounter\.com|sentry\.io)\//, async (route) => {
    const request = route.request();
    bodies.push(request.postData() ?? '');
    sent.push(request.url(), JSON.stringify(await request.allHeaders()), request.postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await page.route(/peerjs\.com/, (route) => route.abort()); // no matchmaking server: joining fails, which is reported too
  // Reached from another page with the code in its address, as after a reload without it.
  await page.goto('/?telemetry&join=QWXYZ', { referer: `${baseURL}?join=QWXYZ` });
  await waitForGame(page);
  expect(await page.evaluate(() => document.referrer)).toContain('QWXYZ');
  // Sentry has sent the page load (its span ends once the page has been quiet for a while) and what a match measured.
  await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.trackMatch(); for (let i = 0; i < 40; i++) k.matchStats!.frame(16); k.endTracking('quit'); });
  await expect.poll(() => ['pageload', 'game.match'].filter((op) => !bodies.some((b) => b.includes(`"${op}"`))), { timeout: 45_000 }).toEqual([]);
  expect(sent.some((s) => s.includes('goatcounter.com'))).toBe(true);
  expect(sent.flatMap((s) => s.match(/.{0,80}QWXYZ/g) ?? [])).toEqual([]);
});

test('a config error is reported without the text that was typed, at the start and in online play', async ({ page }) => {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  const reported = () => bodies.join('\n');
  await openGame(page, { query: '?telemetry', tweaks: { 'config/ships/talon_interceptor.json': { crew: 'zq typed words' } }, wait: false });
  await expect(page.getByText('zq typed words')).toBeVisible(); // the player is told
  await expect.poll(reported, { timeout: 15000 }).toContain('crew must be a number, not (typed text)');
  expect(reported()).not.toContain('zq typed words');

  // A guest refusing the host's tweaks: neither the report nor the trail of console messages before it says what was typed.
  await openGame(page, { query: '?telemetry&notweaks' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  bodies.length = 0;
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} }, 1, 'ABCDE');
    k.online!.receive({ type: 'tweaks', files: { 'config/ships/talon_interceptor.json': { crew: 'zq host words' } }, config: 'x' });
  });
  await expect.poll(reported, { timeout: 15000 }).toContain('(typed text)');
  expect(reported()).not.toContain('zq host words');
});

test.describe('a config error with error reporting already loaded', () => {
  test.use({ allowedErrors: /an unrelated error/ });

  test('leaves what was typed out of the console trail too', async ({ page }) => {
    const bodies: string[] = [];
    await page.route('https://*.sentry.io/**', (route) => {
      bodies.push(route.request().postData() ?? '');
      return route.fulfill({ status: 200, body: '{}' });
    });
    // An error while the config is still loading brings in error reporting early.
    await page.route('**/config/teams.json', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue(); });
    await page.addInitScript(() => { setTimeout(() => { throw new Error('an unrelated error'); }, 700); });
    await openGame(page, { query: '?telemetry', tweaks: { 'config/ships/talon_interceptor.json': { crew: 'zq typed words' } }, wait: false });
    await expect.poll(() => bodies.join('\n'), { timeout: 15000 }).toContain('crew must be a number, not (typed text)');
    expect(bodies.join('\n')).not.toContain('zq typed words');
  });
});
