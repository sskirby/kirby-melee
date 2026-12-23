// Hosting and joining in the Play online dialog: each step shows as it happens, a failure says
// why in words a player can act on, and (with reporting on) it reaches Sentry and GoatCounter.
// PeerJS is replaced by a stand-in the test drives, so no matchmaking server is needed.
import { test, expect, openGame, noPixels, TWEAKS_KEY } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { Peer as PeerType } from 'peerjs';
import { PROTOCOL_VERSION } from '../src/protocol.ts';
import type { Channel, NetLink } from '../src/net.ts';
import { fakeLink } from './fakes/relay-link.ts';
import { scriptedPeerJsScript } from './fakes/scripted-peerjs.ts';

/** Every NetLink the dialog makes loads the scripted stand-in for PeerJS (e2e/fakes/scripted-peerjs.ts). */
async function fakePeerJs(page: Page) {
  await page.addScriptTag({ content: scriptedPeerJsScript });
  await page.evaluate(() => {
    const lobby = window.kirbyMelee.lobby;
    const newLink = lobby.newLink.bind(lobby);
    lobby.newLink = (role) => {
      const link = newLink(role);
      link.load = async () => { link.onStage('library'); return window.ScriptedPeer as unknown as typeof PeerType; };
      return link;
    };
  });
}

/** What reached Sentry and GoatCounter. */
async function reports(page: Page) {
  const sentry: string[] = [], counted: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    sentry.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await page.route('https://*.goatcounter.com/**', (route) => {
    counted.push(new URL(route.request().url()).searchParams.get('p') ?? '');
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });
  return { sentry, counted };
}

const status = (page: Page) => page.locator('#online-status');

test('joining a code nobody hosts shows each step, says so, and is reported', async ({ page }) => {
  const { sentry, counted } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-ABCDE' }));
  await expect(status(page)).toHaveText(/^No game with that code/);
  await expect(status(page)).toHaveClass(/text-error/);

  await expect.poll(() => counted).toContain('online/failed/join/connect/peer-unavailable');
  await expect.poll(() => sentry.find((b) => b.includes('No game with that code')) ?? '', { timeout: 15000 }).not.toBe('');
  const event = sentry.find((b) => b.includes('No game with that code'))!;
  expect(event).toContain('"stage":"connect"');
  expect(event).toContain('"role":"join"');
  expect(event, 'the room code stays out of reports').not.toContain('ABCDE');
});

test('a game can be hosted, and a code joined, from the keyboard alone', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await fakePeerJs(page);
  const step = () => page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  const focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  for (let i = 0; i < 40 && await focused() !== 'btn-online'; i++) { await page.keyboard.press('Tab'); await step(); }
  // Held down, Enter opens the dialog and goes no further.
  for (let i = 0; i < 3; i++) { await page.keyboard.down('Enter'); await step(); }
  await page.keyboard.up('Enter');
  await expect(page.locator('#online')).toBeVisible();
  expect(await focused()).toBe('btn-host');
  expect(await page.evaluate(() => window.kirbyMelee.lobby.pending)).toBeNull();

  await page.keyboard.press('Tab');
  await page.keyboard.type('abcde');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // on Join
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-ABCDE' }));
  await expect(status(page)).toHaveText(/^No game with that code/);

  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+Tab');
  expect(await focused()).toBe('btn-host');
  await page.keyboard.press('Enter');
  await expect(page.locator('#room-code')).toBeVisible();
  expect(await focused()).toBe('btn-copy-link');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // on Cancel
  await step();
  await expect(page.locator('#menu')).toBeVisible();
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('menu');
});

test('a failed join from an invite link: the room code in the address stays out of the report', async ({ page }) => {
  const { sentry } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await fakePeerJs(page);
  await page.evaluate(() => history.replaceState(null, '', '/?join=QWXYZ&telemetry'));
  await page.evaluate(() => window.kirbyMelee.lobby.open('QWXYZ'));
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-QWXYZ' }));
  await expect.poll(() => sentry.find((b) => b.includes('No game with that code')) ?? '', { timeout: 15000 }).not.toBe('');
  expect(sentry.join('\n')).not.toContain('QWXYZ');
});

test('an invite link\'s code leaves the address once its room is gone or the player turned away from it, and not before', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  const address = () => page.evaluate(() => location.pathname + location.search);
  /** As when the page is opened with an invite link (the stand-in for PeerJS can't be in place that early). */
  const openInvite = async () => {
    await page.evaluate(() => { history.replaceState(null, '', '/?join=QWXYZ&notelemetry=1'); void window.kirbyMelee.lobby.open('QWXYZ'); });
    await expect(status(page)).toHaveText('Connecting to the host...');
    expect(await address(), 'while it is trying').toBe('/?join=QWXYZ&notelemetry=1');
  };

  await openInvite();
  await page.click('#btn-online-cancel');
  expect(await address(), 'cancelled').toBe('/?notelemetry=1');

  await openInvite();
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: '' }));
  await expect(status(page)).toContainText('No game with that code');
  expect(await address(), 'the room is gone').toBe('/?notelemetry=1');

  // The room may still be there: a reload tries again.
  await openInvite();
  await page.evaluate(() => window.__peers!.at(-1)!.conns[0].emit('error', { type: 'negotiation-failed', message: '' }));
  await expect(status(page)).toContainText('direct connection');
  expect(await address(), 'no way through').toBe('/?join=QWXYZ&notelemetry=1');

  await openInvite();
  await page.fill('#join-code', 'qwxyz');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  expect(await address(), 'the same room tried again').toBe('/?join=QWXYZ&notelemetry=1');
  await page.fill('#join-code', 'ABCDE');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  expect(await address(), 'another room tried instead').toBe('/?notelemetry=1');

  await openInvite();
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  expect(await address(), 'hosting instead').toBe('/?notelemetry=1');

  // The join gets through: the code stays for as long as the game lasts.
  await openInvite();
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => { window.__relay = async () => {}; const { lobby } = window.kirbyMelee; lobby.connected(window.__link as unknown as NetLink, 1, 'QWXYZ'); });
  expect(await address(), 'playing').toBe('/?join=QWXYZ&notelemetry=1');
  await page.evaluate(() => window.__link.deliver({ type: 'bye' }));
  await expect(page.locator('#toast')).toContainText('Your opponent left the game.');
  expect(await address(), 'the game is over').toBe('/?notelemetry=1');

  // A guest or a spectator who loses the connection gets back in by reloading: the host's room stays open.
  for (const [me, told] of [[1, 'Lost the connection to your opponent.'], [2, 'Lost the connection to the host.']] as const) {
    await openInvite();
    await fakeLink(page, '__link', '__relay');
    await page.evaluate((me) => { window.kirbyMelee.lobby.connected(window.__link as unknown as NetLink, me, 'QWXYZ'); window.__link.onClose!(); }, me);
    await expect(page.locator('#toast')).toContainText(told);
    expect(await address(), 'cut off').toBe('/?join=QWXYZ&notelemetry=1');
  }
  // With the fight still on screen too, also if they leave the page from there and come Back.
  await openInvite();
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.lobby.connected(window.__link as unknown as NetLink, 1, 'QWXYZ');
    k.state = 'playing';
    window.__link.onClose!();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  expect(await page.evaluate(() => [window.kirbyMelee.online, window.kirbyMelee.state])).toEqual([null, 'menu']);
  expect(await address(), 'cut off mid-fight').toBe('/?join=QWXYZ&notelemetry=1');
});

test('a direct connection that cannot be made fails at once with what to try', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.conns[0].emit('error', { type: 'negotiation-failed', message: 'Negotiation failed.' }));
  await expect(status(page)).toHaveText(/Could not open a direct connection.*phone hotspot/);
});

test('reaching the host takes a while: the dialog says it is still trying', async ({ page }) => {
  await page.clock.install();
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await page.clock.runFor(100); // the stand-in server answers
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.clock.runFor(7000);
  await expect(status(page)).toHaveText(/^Still trying to reach the host/);
});

test('a host that loses the matchmaking server says nobody can join, then that it is back, or that its code is gone', async ({ page }) => {
  const { counted } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(status(page)).toHaveText('Waiting for your opponent to join...');
  await expect(page.locator('#room-code')).toBeVisible();

  // As PeerJS does: a network error, then the disconnect.
  const drop = () => page.evaluate(() => {
    const p = window.__peers!.at(-1)!;
    p.emit('error', { type: 'network', message: 'Lost connection to server.' });
    p.disconnected = true;
    p.emit('disconnected');
  });
  await drop();
  await expect(status(page)).toHaveText(/nobody can join right now. Reconnecting/);
  await expect.poll(() => page.evaluate(() => window.__peers!.at(-1)!.reconnects)).toBe(1);
  await page.evaluate(() => window.__peers!.at(-1)!.emit('open'));
  await expect(status(page)).toHaveText('Waiting for your opponent to join...');
  expect(await page.evaluate(() => window.__peers!.at(-1)!.destroyed), 'still the same room').toBe(false);

  await drop();
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'unavailable-id', message: 'taken' }));
  await expect(status(page)).toHaveText(/your room code stopped working/);
  await expect(page.locator('#room-code')).toHaveCount(0);
  await expect(page.locator('#btn-host'), 'free to host again').toBeVisible();
  await expect.poll(() => counted).toContain('online/failed/host/server/lost');
});

/**
 * Someone joins the room this page hosts, through the scripted PeerJS; they are window.__guests'
 * newest. `press` is clicked first, in the same turn of the page, so no timer the click starts can
 * run before the knock. `token` is what they ask for the seat with. Returns whether the peer was destroyed by then.
 */
const knock = (page: Page, press?: string, token?: string) => page.evaluate(([press, token]) => {
  if (press) document.querySelector<HTMLElement>(press)!.click();
  const destroyed = window.__peers!.at(-1)!.destroyed;
  const c = new window.ScriptedConnection();
  ((window as unknown as { __guests?: unknown[] }).__guests ??= []).push(c);
  window.__peers!.at(-1)!.emit('connection', c);
  c.open = true;
  c.emit('open');
  c.emit('data', { type: 'ask', token });
  return destroyed;
}, [press, token]);
/** A message from the `i`th to join. */
const says = (page: Page, i: number, m: object) => page.evaluate(([i, m]) => {
  (window as unknown as { __guests: { emit(ev: string, m: object): void }[] }).__guests[i].emit('data', m);
}, [i, m] as const);
const sentTypes = (page: Page, i: number) => page.evaluate((i) => (window as unknown as { __guests: { sent: { type: string }[] }[] }).__guests[i].sent.map((m) => m.type), i);

test('when the guest leaves, the host waits in the dialog with the same code, and whoever joins next plays; a dead code is noticed', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  const code = await page.locator('#room-code').textContent();
  const link = await page.locator('#invite-link').inputValue();
  const online = () => page.evaluate(() => { const o = window.kirbyMelee.online; return o && (o.waiting ? 'waiting' : 'playing'); });
  await knock(page);
  await expect.poll(online).toBe('playing');
  await expect(page.locator('#menu')).toBeVisible();
  // A spectator too, playing by the host's config.
  await knock(page);
  await page.evaluate(() => {
    const o = window.kirbyMelee.online!, [sp] = o.spectators;
    o.fromSpectator(sp, { type: 'hello', v: 0, config: o.configHash, n: 0 });
  });
  await says(page, 1, { type: 'watch' });
  expect(await page.evaluate(() => window.kirbyMelee.online!.watcherCount)).toBe(1);

  await page.evaluate(() => { window.kirbyMelee.picks[1].ready = true; });
  await says(page, 0, { type: 'bye' });
  await expect(status(page)).toHaveText('Your opponent left the game. Your room is still open: waiting for someone to join with the same code...');
  await expect(page.locator('#room-code')).toHaveText(code!);
  await expect(page.locator('#invite-link')).toHaveValue(link);
  await expect(page.locator('#room-watchers')).toHaveText('1 person is still watching.');
  await expect(page.locator('#announcer')).toContainText('1 person is still watching.');
  await expect(page.locator('#net-info')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __guests: { sent: { type: string; picks: { ready: boolean }[] }[] }[] }).__guests[1].sent.at(-1)), 'the spectator sees nobody ready')
    .toMatchObject({ type: 'view', waiting: true, picks: [{ ready: false }, { ready: false }] });
  // On a small phone held sideways the status keeps clear of the line below it.
  await page.setViewportSize({ width: 568, height: 320 });
  const [above, below] = [await status(page).evaluate((e) => e.getBoundingClientRect().top + e.scrollHeight), (await page.locator('#room-watchers').boundingBox())!.y];
  expect(above).toBeLessThanOrEqual(below);
  await page.setViewportSize({ width: 1400, height: 900 });

  // The next guest gets the seat.
  await knock(page);
  await expect.poll(online).toBe('playing');
  await expect(page.locator('#menu')).toBeVisible();
  expect((await sentTypes(page, 2)).slice(0, 2)).toEqual(['welcome', 'hello']);

  // The matchmaking server goes during the game, so nobody can join once this guest has left too.
  await page.evaluate(() => { const p = window.__peers!.at(-1)!; p.disconnected = true; p.emit('disconnected'); });
  await says(page, 2, { type: 'bye' });
  await expect(status(page)).toHaveText(/^Your opponent left the game\. Lost touch with the matchmaking server, so nobody can join right now/);
  await page.evaluate(() => window.__peers!.at(-1)!.emit('open'));
  await expect(status(page)).toHaveText('Waiting for your opponent to join...');
  await page.evaluate(() => {
    const p = window.__peers!.at(-1)!;
    p.emit('disconnected');
    p.emit('error', { type: 'unavailable-id', message: 'taken' });
  });
  await expect(status(page)).toHaveText(/your room code stopped working/);
  await expect(page.locator('#btn-host'), 'free to host again').toBeVisible();
  expect(await online()).toBe(null);
  expect((await sentTypes(page, 1)).at(-1), 'the spectator is told').toBe('bye');
});

test('an Esc or Enter meant for the match as the guest leaves does nothing to the room; an Esc a moment later closes it', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await fakePeerJs(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  await knock(page);
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  const tick = (seconds: number) => page.evaluate((s) => { for (let t = 0; t < s; t += 1 / 60) window.kirbyMelee.tick(1 / 60); }, seconds);
  await page.keyboard.press('Escape'); // in the same frame, before...
  await says(page, 0, { type: 'bye' });
  await tick(0.1);
  await page.keyboard.press('Escape'); // ...and just after
  await page.evaluate(() => document.querySelector('#btn-copy-link')!.addEventListener('click', () => { document.title = 'copied'; }));
  await page.keyboard.press('Enter');
  await tick(0.1);
  expect(await page.title(), 'Enter did not press Copy').not.toBe('copied');
  await expect(page.locator('#room-code')).toBeVisible();
  await tick(1);
  await expect(page.locator('#room-code'), 'an Esc is not kept for later').toBeVisible();
  await page.keyboard.press('Escape');
  await tick(0.1);
  await expect(page.locator('#menu')).toBeVisible();
  expect(await page.evaluate(() => window.kirbyMelee.online)).toBe(null);
});

test('a spectator told that the seat is free joins again, with the same code', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => {
    window.__relay = async () => {};
    history.replaceState(null, '', '/?join=QWXYZ&notelemetry=1');
    window.__link.deliver({ type: 'seat', free: true }); // already there as its session begins
    window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, 2, 'QWXYZ');
  });
  await expect(status(page)).toHaveText('Connecting to the host...');
  await expect(page.locator('#online')).toBeVisible();
  expect(await page.evaluate(() => [window.kirbyMelee.lobby.joinCode, location.search])).toEqual(['QWXYZ', '?join=QWXYZ&notelemetry=1']);
});

test('a spectator has a button for the free seat only while there is one, and pressing it joins again as the player', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await fakePeerJs(page);
  await fakeLink(page, '__link', '__relay');
  const sent: string[] = [];
  await page.exposeFunction('__relay', (m: unknown) => { sent.push(JSON.stringify(m)); });
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.connectOnline(window.__link as unknown as NetLink, 2, 'QWXYZ');
  });
  const view = (waiting: boolean) => page.evaluate((waiting) => {
    const k = window.kirbyMelee;
    window.__link.deliver({ type: 'view', mode: 'duel', hazards: 'normal', menu: true, waiting, picks: k.picks.map((p) => ({ ship: p.ship, ready: false, budget: p.budget, team: p.team })) });
  }, waiting);
  const button = page.locator('#btn-take-seat');
  await view(false);
  await expect(page.locator('.spectating')).toContainText('when both players are ready');
  await expect(button).toHaveCount(0);
  await view(true);
  await expect(button).toBeVisible();
  // Someone else was quicker: still watching.
  await button.click();
  await page.evaluate(() => window.__link.deliver({ type: 'seat', free: false }));
  await expect(page.locator('#toast')).toHaveText('Someone else is already taking that place.');
  await view(false);
  await expect(button).toHaveCount(0);
  await view(true);
  await button.click();
  await expect.poll(() => sent.filter((m) => m.includes('sit')).length, 'both presses ask the host').toBe(2);
  await page.evaluate(() => window.__link.deliver({ type: 'seat', free: true }));
  await expect(status(page)).toHaveText('Connecting to the host...');
  expect(await page.evaluate(() => window.kirbyMelee.lobby.joinCode)).toBe('QWXYZ');
});

test('Cancel closes a room that was waiting for its next guest, saying goodbye to the spectators first', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  await knock(page);
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  await knock(page);
  await says(page, 0, { type: 'bye' });
  await expect(page.locator('#room-code')).toBeVisible();
  // Someone joins just as the host cancels: too late, though the room is still open for the goodbye. (Once
  // it is destroyed, PeerJS reports no more connections, so the knock mustn't wait for another turn.)
  expect(await knock(page, '#btn-online-cancel'), 'open until the goodbye has had time to arrive').toBe(false);
  expect((await sentTypes(page, 1)).at(-1)).toBe('bye');
  await expect(page.locator('#menu')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__peers!.at(-1)!.destroyed)).toBe(true);
  expect(await page.evaluate(() => window.kirbyMelee.online)).toBe(null);
});

test('a host hears when someone could not get through, and keeps waiting (counted, not reported as an error)', async ({ page }) => {
  const { sentry, counted } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  await page.evaluate(() => {
    // (Its connection fails before it opens, as when ICE finds no route between the two networks.)
    const conn = new window.ScriptedConnection();
    window.__peers!.at(-1)!.emit('connection', conn);
    conn.emit('error', { type: 'negotiation-failed', message: 'failed' });
  });
  await expect(status(page)).toHaveText(/Someone tried to join, but their connection never opened.*Still waiting/);
  await expect(page.locator('#room-code')).toBeVisible();
  // From the host's side a joiner who gave up looks the same as a blocked network: only counted.
  await expect.poll(() => counted).toContain('online/knock-failed/negotiation-failed');
  await page.waitForTimeout(1000);
  expect(sentry.join('\n')).not.toContain('Someone tried to join');
  expect(sentry.join('\n')).not.toContain('JoinError');
});

test('an online message that comes out of turn is logged in Sentry, once, with who got it and where their game stood', async ({ page }) => {
  const { sentry } = await reports(page);
  // Sentry comes in a file of its own: it is still on its way when the message comes.
  let arrive = () => {};
  const held = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route(/\/assets\/(?!index|texture-worker)[^/]*\.js$/, async (route) => { await held; await route.continue(); });
  await openGame(page, { query: '?telemetry' });
  await page.evaluate(() => {
    const g = window.kirbyMelee, link: Channel = { send() {}, close() {}, onMessage() {}, onClose() {} };
    g.connectOnline(link as NetLink, 1, 'TEST');
    for (let i = 0; i < 3; i++) link.onMessage({ type: 'duel', k: 0, crew: [3, 0] });
  });
  expect(await page.evaluate(() => '__SENTRY__' in window)).toBe(false);
  arrive();
  const logs = () => sentry.join('\n').match(/"body":"online message out of turn: duel".*?}}/g) ?? [];
  await expect.poll(() => logs().length, { timeout: 15000 }).toBe(1);
  expect(logs()[0]).toContain('"role":{"value":"join"');
  expect(sentry.join('\n')).toContain('"state":{"value":"menu"');
});

test('Cancel while a join is still trying counts as giving up; pressing Join again does not', async ({ page }) => {
  const { counted } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.click('#online-join button[type=submit]'); // trying again
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.click('#btn-online-cancel');
  await expect.poll(() => counted.filter((p) => p.startsWith('online/gave-up/'))).toEqual(['online/gave-up/join/connect']);
  await page.waitForTimeout(500);
  expect(counted.filter((p) => p.startsWith('online/gave-up/'))).toHaveLength(1);
});

test('a second knock while the first has not opened takes the seat: the joiner who tried again is let in, not told "full"', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  await page.evaluate(() => {
    const knock = () => {
      const c = new window.ScriptedConnection();
      window.__peers!.at(-1)!.emit('connection', c);
      return c;
    };
    const first = knock(); // never opens: they gave up
    const second = knock();
    second.open = true;
    second.emit('open');
    second.emit('data', { type: 'ask' });
    (window as unknown as Record<string, unknown>).__knocks = [first, second];
  });
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __knocks: { sent: unknown[] }[] }).__knocks.map((k) => k.sent[0])))
    .toEqual([undefined, { type: 'welcome', role: 'play' }]);
});

test('an error on a connection in use is reported, once for each kind, with who had it', async ({ page }) => {
  const { sentry } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await page.exposeFunction('__relay', () => {}); // nobody at the other end
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.connectOnline(window.__link as unknown as NetLink, 0, 'ABCDE');
    const link = window.__link as unknown as Channel;
    const spec: Channel = { send() {}, close() {}, onMessage: () => {}, onClose() {} };
    k.online!.addSpectator(spec);
    for (let i = 0; i < 3; i++) link.onError!('message-too-big');
    spec.onError!('message-too-big');
    link.onError!('connection-closed');
  });
  const events = () => sentry.filter((b) => b.includes('"type":"LinkError"'));
  await expect.poll(() => events().length, { timeout: 15000 }).toBe(3);
  const tags = (b: string) => ['role', 'to', 'kind'].map((t) => new RegExp(`"${t}":"([^"]*)"`).exec(b.slice(b.indexOf('"tags"')))?.[1]);
  expect(events().map(tags)).toEqual([['host', 'player', 'message-too-big'], ['host', 'spectator', 'message-too-big'], ['host', 'player', 'connection-closed']]);
  expect(events().join(), 'the room code stays out of reports').not.toContain('ABCDE');
});

/** This page in an online game with nobody at the other end: as the guest (1) or a spectator (2), with reporting on. */
async function alone(page: Page, me: number) {
  const sent = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await page.exposeFunction('__relay', () => {});
  await fakeLink(page, '__link', '__relay');
  await page.evaluate((me) => {
    window.kirbyMelee.setRendering(false);
    window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, me, 'ABCDE');
  }, me);
  return sent;
}

test('a connection that closes with no goodbye is counted; one after a goodbye is not', async ({ page }) => {
  const { counted } = await alone(page, 1);
  await page.evaluate(() => { window.kirbyMelee.online!.receive({ type: 'bye' }); window.__link.onClose!(); });
  await expect(page.locator('#toast')).toHaveText('Your opponent left the game.');
  await page.evaluate(() => {
    window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, 1, 'ABCDE');
    window.__link.onClose!();
  });
  await expect(page.locator('#toast')).toHaveText('Lost the connection to your opponent.');
  await expect.poll(() => counted.filter((c) => c.startsWith('online/closed'))).toEqual(['online/closed/join']);
});

test('two releases that meet are counted as a failed join, but not once the two have played', async ({ page }) => {
  const { counted } = await alone(page, 1);
  const outdated = () => counted.filter((c) => /outdated|failed/.test(c));
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.online!.mixed = { id: 'other', at: 0 }; // as after coming back to a match with another release
    k.online!.receive({ type: 'bye', outdated: true });
  });
  await expect(page.locator('#toast, #online-status')).toContainText('of the game');
  await expect.poll(outdated).toEqual(['online/outdated/join']);
  await page.evaluate((v) => {
    const k = window.kirbyMelee;
    k.release = { id: 'this', at: 1 };
    k.connectOnline(window.__link as unknown as NetLink, 1, 'ABCDE');
    k.online!.receive({ type: 'hello', v, release: { id: 'other', at: 2 }, config: 'x' });
  }, PROTOCOL_VERSION);
  await expect.poll(outdated).toEqual(['online/outdated/join', 'online/failed/join/hello/older']);
});

test('a world from the host that cannot be loaded is reported, for a spectator arriving and at the end of a duel', async ({ page }) => {
  const { sentry } = await alone(page, 2);
  const start = await page.evaluate(() => {
    const { ships, net: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } } = window.kirbyMelee.config;
    return {
      seed: 1, mode: 'duel', ships: ships.slice(0, 2).map((s) => s.id), teams: null, hazards: 'normal', delayTicks: 6, hashEvery: 60,
      tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
    };
  });
  await page.evaluate((start) => window.kirbyMelee.online!.receive({ type: 'match', start, duels: [], n: 5, s: {}, p: false, by: -1, tally: [0, 0, 0] }), start);
  await expect(page.locator('#toast')).toHaveText('Could not load the match from the host.');
  await page.evaluate((start) => {
    const k = window.kirbyMelee;
    k.connectOnline(window.__link as unknown as NetLink, 2, 'ABCDE');
    k.online!.receive({ type: 'match', start, duels: [], n: 0, p: false, by: -1, tally: [0, 0, 0] });
    k.online!.receive({ type: 'over', n: 0, s: {} });
  }, start);
  await expect(page.locator('#toast')).toHaveText('Could not load the end of the match from the host.');
  for (const kind of ['load-match', 'load-ending']) {
    await expect.poll(() => sentry.some((b) => b.includes(`"kind":"${kind}"`) && b.includes('"role":"watch"')), { timeout: 15000 }).toBe(true);
  }
});

test('an invite link pasted in the code box leaves its code there, and a code of the wrong length is not looked up', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  // Fixing a code in the middle: the cursor stays where it is.
  await page.locator('#join-code').pressSequentially('axyde');
  for (const key of ['ArrowLeft', 'ArrowLeft', 'Backspace', 'Backspace']) await page.keyboard.press(key);
  await page.keyboard.type('bc');
  await expect(page.locator('#join-code')).toHaveValue('abcde');
  // A keyboard that composes its words doesn't double them.
  await page.fill('#join-code', '');
  const ime = await page.context().newCDPSession(page);
  for (const text of ['q', 'qw', 'qwx']) await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await ime.send('Input.insertText', { text: 'qwx' });
  await expect(page.locator('#join-code')).toHaveValue('qwx');
  await page.fill('#join-code', 'abc');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('A room code has 5 letters and digits.');
  await expect(status(page)).toHaveClass(/text-error/);
  expect(await page.evaluate(() => window.__peers?.length ?? 0), 'nobody was asked').toBe(0);
  await page.fill('#join-code', 'https://sskirby.github.io/kirby-melee/?join=QWXYZ');
  await expect(page.locator('#join-code')).toHaveValue('QWXYZ');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
});

/** Play this many seconds, on the page's stopped clock. */
const play = (page: Page, seconds: number) => page.evaluate((s) => { for (let t = 0; t < s; t += 1 / 60) window.kirbyMelee.tick(1 / 60); }, seconds);
const overlay = (page: Page) => page.evaluate(() => [window.kirbyMelee.state, window.kirbyMelee.overlay]);

test('a host whose guest is lost mid-match sees how long it waits, and goes on, paused, once they are back', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await fakePeerJs(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  const config = await page.evaluate(() => {
    const { kirbyMelee } = window;
    return new Promise<string>((done) => {
      const connect = kirbyMelee.connectOnline.bind(kirbyMelee);
      kirbyMelee.connectOnline = (...args) => { connect(...args); done(kirbyMelee.online!.configHash); };
      const c = new window.ScriptedConnection();
      (window as unknown as { __guests: unknown[] }).__guests = [c];
      window.__peers!.at(-1)!.emit('connection', c);
      c.open = true;
      c.emit('open');
      c.emit('data', { type: 'ask', token: 'secret' });
    });
  });
  const hello = async (i: number) => says(page, i, { type: 'hello', v: await page.evaluate(() => (window as unknown as { __guests: { sent: { type: string; v: number }[] }[] }).__guests[0].sent.find((m) => m.type === 'hello')!.v), config, n: 0 });
  await hello(0);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.picks[1].ready = true;
    k.online!.setReady();
  });
  expect(await overlay(page)).toEqual(['playing', null]);
  await play(page, 0.5);

  await says(page, 0, { type: 'bye', closing: true });
  await play(page, 0.1);
  const wait = page.locator('#net-wait');
  await expect(wait).toContainText('Your opponent lost connection. Waiting for them to come back...');
  await expect(page.locator('#net-wait-left')).toHaveText(/^Ending the match in (30|2\d)$/);
  await expect(page.locator('#btn-stop-waiting')).toBeVisible();
  // A stranger only gets to watch.
  await knock(page, undefined, 'other');
  await expect.poll(() => sentTypes(page, 1)).toContain('welcome');
  await play(page, 0.1);
  expect(await page.evaluate(() => window.kirbyMelee.online!.absence)).toBe('gone');

  await knock(page, undefined, 'secret');
  await expect.poll(() => page.evaluate(() => window.kirbyMelee.online!.absence)).toBe('back');
  await hello(2);
  expect((await sentTypes(page, 2)).slice(0, 4)).toEqual(['welcome', 'hello', 'name', 'part']); // (the match, with the world in it)
  await play(page, 0.1);
  await expect(wait).toHaveCount(0);
  await expect(page.locator('#pause')).toContainText('Your opponent is back. Either of you can resume.');
  await expect(page.locator('#btn-resume')).toBeEnabled();

  // Lost again while it is paused: Resume does nothing until they are back, and the host can stop waiting.
  await says(page, 2, { type: 'bye', closing: true });
  await play(page, 0.1);
  await expect(page.locator('#btn-resume')).toBeDisabled();
  await expect(wait).toContainText('Your opponent lost connection');
  for (const [width, height] of [[667, 375], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await play(page, 0.1);
    const box = (await wait.boundingBox())!;
    expect(box.y, `on a phone of ${width}x${height}`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('#btn-resume').boundingBox())!.y);
  }
  await page.click('#btn-stop-waiting');
  await expect(status(page)).toHaveText(/^You stopped waiting for your opponent\. Your room is still open/);
});

test('between two duels a host whose guest is lost can stop waiting, by button or by holding Esc, and keeps the room', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await page.exposeFunction('__relay', () => {});
  const lostBetween = async () => {
    await fakeLink(page, '__link', '__relay');
    await page.evaluate(() => {
      const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
      k.connectOnline(Object.assign(window.__link, { token: 'secret', holdSeat: () => 'back' }) as unknown as NetLink, 0, 'ABCDE');
      const o = k.online!, { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = k.config.net;
      o.beginMatch({
        seed: 1, mode: 'team', ships: [ids[0], ids[2]], teams: [[ids[0], ids[1]], [ids[2], ids[3]]], hazards: 'normal', delayTicks: 6, hashEvery: 60,
        tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
      });
      o.duelOver({ winner: 0, crew: [5, 0], energy: [5, 0] } as Parameters<typeof o.duelOver>[0]);
    });
    await play(page, 0.1);
    expect(await overlay(page)).toEqual(['between', 'between']);
    await expect(page.locator('#btn-stop-waiting')).toHaveCount(0);
    await page.evaluate(() => window.__link.deliver({ type: 'bye', closing: true }));
    await play(page, 0.1);
    await expect(page.locator('#between')).toContainText('Your opponent lost connection. Waiting for them to come back...');
    await expect(page.locator('#btn-stop-waiting')).toContainText('(hold Esc)');
    await expect(page.locator('#btn-between-quit')).toHaveText('Leave online game');
  };
  const stopped = async () => {
    await expect(status(page)).toHaveText(/^You stopped waiting for your opponent\. Your room is still open/);
    expect(await page.evaluate(() => window.kirbyMelee.online!.waiting)).toBe(true);
    await page.evaluate(() => window.kirbyMelee.leaveOnline());
  };
  await lostBetween();
  await page.keyboard.press('Escape'); // a tap does nothing
  await play(page, 0.1);
  expect(await overlay(page)).toEqual(['between', 'between']);
  await expect(page.locator('#between')).not.toContainText('Hold Esc to leave');
  await page.keyboard.down('Escape');
  await play(page, 0.5);
  await expect.poll(() => page.locator('#btn-stop-waiting').evaluate((el) => el.style.backgroundImage)).toMatch(/ (49|50|51)[.\d]*%/); // fills up
  await play(page, 0.6);
  await page.keyboard.up('Escape');
  await stopped();
  await lostBetween();
  await page.click('#btn-stop-waiting');
  await stopped();
});

test('a guest whose host is gone for good hears so in the end, and only a count of it is reported', async ({ page }) => {
  const { sentry, counted } = await reports(page);
  await noPixels(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await fakePeerJs(page);
  const peers = () => page.evaluate(() => window.__peers?.length ?? 0);
  const comeBack = (seconds: number) => page.evaluate((s) => { window.kirbyMelee.config.net.rejoinSeconds = s; window.kirbyMelee.lobby.comeBack('ABCDE'); }, seconds);
  const fails = async (type: string) => {
    await expect(status(page)).toHaveText(/Connecting to the host/);
    await page.evaluate((type) => window.__peers!.at(-1)!.emit('error', { type, message: 'gone' }), type);
  };
  await comeBack(3);
  // Turned away as the host has yet to notice that our seat is free: it may be let in a moment later.
  await expect(status(page)).toHaveText(/Connecting to the host/);
  await page.evaluate(() => { const c = window.__peers!.at(-1)!.conns[0]; c.open = true; c.emit('open'); });
  await expect(status(page)).toHaveText(/Waiting for the host to answer/);
  await page.evaluate(() => window.__peers!.at(-1)!.conns[0].emit('data', { type: 'full' }));
  await expect(status(page)).toHaveText(/trying again/);
  await expect(page.locator('#announcer'), 'a screen reader is not read every step of every try').toHaveText('Lost the connection, so getting you back into the fight.');
  // The next try goes to the same room, whatever is in the box by then.
  await page.fill('#join-code', 'zzzzz');
  await fails('peer-unavailable');
  expect(await page.evaluate(() => window.__peers!.at(-1)!.conns[0].to)).toMatch(/ABCDE$/);
  await expect(status(page)).toHaveText('Could not get back into the fight. The host\'s game is gone.');
  await expect(page.locator('#announcer')).toHaveText('Could not get back into the fight. The host\'s game is gone.');
  await expect.poll(() => counted).toContain('online/not-back/join');
  expect(counted.filter((c) => c.includes('online/failed'))).toEqual([]);

  // Closing the dialog ends the tries.
  await comeBack(30);
  await fails('peer-unavailable');
  await expect(status(page)).toHaveText(/trying again/);
  const n = await peers();
  await page.evaluate(() => window.kirbyMelee.leaveOnline());
  await page.waitForTimeout(2300); // (longer than the wait between two tries)
  expect(await peers()).toBe(n);
  expect(sentry.join('\n')).not.toContain('JoinError');
});

test('a host whose copy is outdated reloads, and its room opens again with the same code; the next reload opens the menu', async ({ page }) => {
  await noPixels(page);
  await page.routeWebSocket(/peerjs/, () => {}); // for the page once reloaded: a server that never answers
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  const code = (await page.locator('#room-code').textContent())!;
  await knock(page);
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  await page.evaluate(() => { window.kirbyMelee.release = { id: 'old', at: 1 }; });
  await says(page, 0, { type: 'hello', v: PROTOCOL_VERSION, release: { id: 'new', at: 2 }, config: 'x', n: 0 });
  await expect(status(page)).toHaveText('Your copy of the game is older than your opponent\'s. Reload the page for the latest version, which opens your room again with the same code.');
  await expect(page.locator('#btn-host')).toHaveCount(0);
  // It came up unasked: an Enter meant for the picker must not reload the page.
  await expect(page.locator('#btn-lobby-reload')).not.toBeFocused();
  // Join with no code, or half of one, doesn't take the offer away.
  for (const typed of ['', 'AB']) {
    await page.fill('#join-code', typed);
    await page.click('#online-join button[type=submit]');
    await expect(status(page)).toHaveText(typed ? /^A room code has 5/ : /^Type the room code/);
    await expect(page.locator('#btn-lobby-reload')).toBeVisible();
  }
  await Promise.all([page.waitForEvent('load'), page.click('#btn-lobby-reload')]);
  await expect.poll(() => page.evaluate(() => { const l = window.kirbyMelee?.lobby; return l && [l.role, window.kirbyMelee.overlay]; })).toEqual(['host', 'online']);
  await expect(page.locator('#online-status')).toHaveText('Contacting the matchmaking server...');
  await expect(page.locator('#btn-host, #online-join'), 'nothing to press that drops the old code').toHaveCount(0);
  // The server can't be reached at first: hosting again, or another reload, still goes for the old code.
  await fakePeerJs(page);
  await page.evaluate(async (code) => {
    void window.kirbyMelee.lobby.host({ code });
    while (!window.__peers?.length) await Promise.resolve();
    window.__peers[0].emit('error', { type: 'network', message: 'Lost connection to server.' });
  }, code);
  await expect(page.locator('#btn-host')).toBeVisible();
  for (const typed of ['', 'AB']) {
    await page.fill('#join-code', typed);
    await page.click('#online-join button[type=submit]');
    await expect(status(page)).toHaveText(typed ? /^A room code has 5/ : /^Type the room code/);
  }
  expect(await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    const kept = sessionStorage.getItem('kirbyMelee.room');
    sessionStorage.removeItem('kirbyMelee.room');
    return kept;
  })).toContain(code);
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toHaveText(code);
  await expect(status(page)).toHaveText(/Your room is open again, with the same code/);
  await page.reload();
  await expect(page.locator('#btn-online')).toBeVisible();
  expect(await page.evaluate(() => window.kirbyMelee.overlay)).toBe('menu');
});

test('only a reload opens an outdated host\'s room again: not one after Cancel, nor after Back, nor a friend\'s invite', async ({ page }) => {
  await noPixels(page);
  await page.routeWebSocket(/peerjs/, () => {});
  await openGame(page);
  const kept = () => page.evaluate(() => sessionStorage.getItem('kirbyMelee.room'));
  const ask = () => page.evaluate(() => window.kirbyMelee.leaveOnline({ reason: 'Old.', reload: true, reopen: { code: 'ABCDE', token: 'x' } }));
  const shown = () => page.evaluate(() => { const k = window.kirbyMelee; return k && [k.overlay, k.lobby.role, k.lobby.again?.code]; });
  await ask();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  expect(await kept()).toContain('ABCDE');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(await kept()).toBeNull();
  await page.click('#btn-online-cancel');
  await page.reload();
  await expect(page.locator('#btn-online')).toBeVisible();
  expect(await shown()).toEqual(['menu', 'join', undefined]);
  await ask();
  await page.goto('/?join=FRIEN&notelemetry');
  await expect.poll(shown).toEqual(['online', 'join', undefined]);
  await expect(page.locator('#join-code')).toHaveValue('FRIEN');
  await page.goto('/?notelemetry');
  await expect(page.locator('#btn-online')).toBeVisible();
  // One who has turned to another tab by now, whose page gets no more paints, opens it all the same.
  await ask();
  await page.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files: { 'config/game.json': { arena: { width: 3000 } } } }));
    window.requestAnimationFrame = () => 0;
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) { if (key === 'kirbyMelee.starting') document.documentElement.dataset.marks = `${document.documentElement.dataset.marks ?? ''}x`; setItem.call(this, key, value); };
    Object.defineProperty(document, 'hidden', { get: () => true });
  }, TWEAKS_KEY);
  await page.goto('/?notelemetry');
  await expect.poll(shown).toEqual(['online', 'host', 'ABCDE']);
  // (Its tweaks are marked as perhaps to blame for a hang only until the menu is there: no frame would take off a second mark.)
  expect(await page.evaluate(() => [window.kirbyMelee.tweaks.tweaked, document.documentElement.dataset.marks])).toEqual([1, 'x']);
});

test('a guest waits for an outdated host to reload, trying again until the room is there, and can call it off', async ({ page }) => {
  const { counted } = await reports(page);
  await noPixels(page);
  await openGame(page, { query: '?telemetry' });
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  const made = () => page.evaluate(() => window.__peers!.length);
  const letIn = async () => {
    await expect.poll(() => page.evaluate(() => !!window.__peers?.at(-1)?.conns[0])).toBe(true);
    await page.evaluate(() => { const c = window.__peers!.at(-1)!.conns[0]; c.open = true; c.emit('open'); });
    // (its keys channel opens by itself a moment later, and only then is the answer listened for)
    await expect.poll(() => page.evaluate(() => { const l = window.kirbyMelee.lobby; return l.stage; })).toBe('answer');
    await page.evaluate(() => window.__peers!.at(-1)!.conns[0].emit('data', { type: 'welcome', role: 'play' }));
    await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  };
  const olderHost = () => page.evaluate((v) => {
    window.kirbyMelee.release = { id: 'new', at: 2 };
    window.__peers!.at(-1)!.conns[0].emit('data', { type: 'hello', v, release: { id: 'old', at: 1 }, config: 'x', n: 0 });
  }, PROTOCOL_VERSION);
  const WHY = 'The host\'s copy of the game is older than yours. Ask them to reload the page. You will rejoin automatically.';
  await letIn();
  await olderHost();
  await expect(status(page)).toHaveText(WHY);
  await expect(page.locator('#btn-host')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get('join')).toBe('ABCDE');
  // Not there yet.
  await expect.poll(made, { timeout: 8000 }).toBe(2);
  await expect.poll(() => page.evaluate(() => !!window.__peers!.at(-1)!.conns[0])).toBe(true);
  const patience = () => page.evaluate(() => window.kirbyMelee.lobby.pending!.net.connectTimeoutSeconds);
  expect(await patience(), 'a try that hangs is soon given up').toBe(8);
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'gone' }));
  await expect(status(page)).toHaveText(WHY);
  // Half a code leaves the wait alone, and Join with the one waited for tries at once.
  await page.fill('#join-code', 'AB');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText(`A room code has 5 letters and digits. ${WHY}`);
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText(WHY);
  // It ran out of time: the connection may be a slow one, so the next gets as long as any.
  await page.evaluate(() => { const l = window.kirbyMelee.lobby; l.failed(l.pending!, Object.assign(new Error('slow'), { type: 'timeout' })); });
  const before = await made();
  await expect.poll(made, { timeout: 8000 }).toBe(before + 1);
  expect(await patience()).toBe(20);
  await letIn();
  await expect(page.locator('#menu')).toBeVisible();
  // It was not updated after all. Cancel ends the wait, and is no join given up.
  await olderHost();
  await expect(status(page)).toHaveText(WHY);
  await expect.poll(made, { timeout: 8000 }).toBe(before + 2);
  await page.click('#btn-online-cancel');
  await page.waitForTimeout(2300); // (longer than the wait between two tries)
  expect(await made()).toBe(before + 2);
  // Nor is a wait that runs out. Then they can host, say.
  await page.evaluate(() => { const k = window.kirbyMelee; k.leaveOnline({ reason: 'Older.', rejoin: 'ABCDE' }); k.lobby.back!.until = 0; });
  await expect.poll(made, { timeout: 8000 }).toBe(before + 3);
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'gone' }));
  await expect(status(page)).toHaveText(/^Could not get back into the host's room/);
  await expect(page.locator('#btn-host')).toBeVisible();
  await expect.poll(() => counted.filter((c) => /not-reloaded|gave-up|peer-unavailable/.test(c))).toEqual(['online/not-reloaded']);
});

test('a guest who loses touch mid-match gets back into the fight by itself, trying again if need be; a reload keeps its seat too', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await fakePeerJs(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  /** The host of the room lets this page in, to play; returns what it asked with. */
  const letIn = async () => {
    await expect.poll(() => page.evaluate(() => !!window.__peers?.at(-1)?.conns[0])).toBe(true);
    const token = await page.evaluate(() => {
      const c = window.__peers!.at(-1)!.conns[0];
      c.open = true;
      c.emit('open');
      return (c.sent[0] as { token?: string }).token;
    });
    await expect(status(page)).toContainText('Waiting for the host to answer');
    await page.evaluate(() => window.__peers!.at(-1)!.conns[0].emit('data', { type: 'welcome', role: 'play', back: true }));
    await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
    return token;
  };
  const token = await letIn();
  expect(token).toMatch(/^[0-9a-f]{32}$/);
  expect(new URL(page.url()).searchParams.get('join'), 'a reload leads back here').toBe('ABCDE');
  const start = await page.evaluate(() => {
    const { ships, net: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } } = window.kirbyMelee.config;
    return {
      seed: 1, mode: 'duel', ships: ships.slice(0, 2).map((s) => s.id), teams: null, hazards: 'normal', delayTicks: 6, hashEvery: 60,
      tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
    };
  });
  const host = (m: object) => page.evaluate((m) => window.__peers!.at(-1)!.conns[0].emit('data', m), m);
  const hello = () => page.evaluate(() => { const o = window.kirbyMelee.online!; o.settled = true; return o.configHash; });
  await host({ type: 'start', ...start, config: await hello() });
  expect(await overlay(page)).toEqual(['playing', null]);
  await play(page, 0.2);

  await page.evaluate(() => { const c = window.__peers!.at(-1)!.conns[0]; c.open = false; c.emit('close'); });
  // Keys meant for the fight don't reach the dialog.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await play(page, 0.1);
  expect((await overlay(page))[1]).toBe('online');
  await expect(status(page)).toHaveText('Lost the connection, so getting you back into the fight. Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'gone' }));
  await expect(status(page)).toHaveText('Lost the connection, so getting you back into the fight. Could not reach the host yet, trying again...');
  await expect(status(page)).toHaveText(/Connecting to the host/);
  expect(await letIn()).toBe(token);
  await hello();
  await host({ type: 'match', start, duels: [], n: 0, p: false, by: -1, tally: [0, 0, 0], ended: false, round: 1, budgets: [100, 100] });
  expect(await overlay(page)).toEqual(['playing', null]);
  await play(page, 0.1);
  await expect(page.locator('#pause')).toContainText('You are back in the fight. Either of you can resume.');

  // The page closes, which may be a reload: the host is told to keep the seat.
  expect(await page.evaluate(() => {
    const { sent } = window.__peers!.at(-1)!.conns[0];
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    return sent.at(-1);
  })).toEqual({ type: 'bye', closing: true });
  await openGame(page);
  await fakePeerJs(page);
  await page.evaluate(() => window.kirbyMelee.lobby.open('ABCDE'));
  expect(await letIn()).toBe(token);
});
