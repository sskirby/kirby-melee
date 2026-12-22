// Hosting and joining in the Play online dialog: each step shows as it happens, a failure says
// why in words a player can act on, and (with reporting on) it reaches Sentry and GoatCounter.
// PeerJS is replaced by a stand-in the test drives, so no matchmaking server is needed.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { Peer as PeerType } from 'peerjs';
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

const status = (page: Page) => page.locator('#online p').last();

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

  // A spectator who loses the connection gets back in by reloading: the players' game goes on.
  await openInvite();
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => { window.kirbyMelee.lobby.connected(window.__link as unknown as NetLink, 2, 'QWXYZ'); window.__link.onClose!(); });
  await expect(page.locator('#toast')).toContainText('Lost the connection to the host.');
  expect(await address(), 'watching, and cut off').toBe('/?join=QWXYZ&notelemetry=1');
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
  await expect(page.locator('#toast')).toHaveText('Your opponent left the game.');
  await expect.poll(() => counted.filter((c) => c.startsWith('online/closed'))).toEqual(['online/closed/join']);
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
  await page.evaluate((start) => window.kirbyMelee.online!.receive({ type: 'match', start, duels: [], n: 5, s: {}, p: false, by: -1 }), start);
  await expect(page.locator('#toast')).toHaveText('Could not load the match from the host.');
  await page.evaluate((start) => {
    const k = window.kirbyMelee;
    k.connectOnline(window.__link as unknown as NetLink, 2, 'ABCDE');
    k.online!.receive({ type: 'match', start, duels: [], n: 0, p: false, by: -1 });
    k.online!.receive({ type: 'over', n: 0, s: {} });
  }, start);
  await expect(page.locator('#toast')).toHaveText('Could not load the end of the match from the host.');
  for (const kind of ['load-match', 'load-ending']) {
    await expect.poll(() => sentry.some((b) => b.includes(`"kind":"${kind}"`) && b.includes('"role":"watch"')), { timeout: 15000 }).toBe(true);
  }
});
