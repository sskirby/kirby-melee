// Hosting and joining in the Play online dialog: each step shows as it happens, a failure says
// why in words a player can act on, and (with reporting on) it reaches Sentry and GoatCounter.
// PeerJS is replaced by a stand-in the test drives, so no matchmaking server is needed.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { Peer as PeerType } from 'peerjs';

declare global {
  interface Window {
    /** The stand-in PeerJS peers made so far, newest last. */
    __peers: FakePeer[];
    /** A stand-in for a connection's RTCPeerConnection: the channels made on it (the keys channel) open straight away. */
    __pc(): { createDataChannel(): EventTarget };
  }
}

interface FakePeer {
  id?: string;
  emit(event: string, arg?: unknown): void;
  disconnected: boolean;
  reconnects: number;
  conns: { emit(event: string, arg?: unknown): void }[];
}

/** Every NetLink the dialog makes loads this stand-in for PeerJS. Peers open (reach the server) at once. */
async function fakePeerJs(page: Page) {
  await page.evaluate(() => {
    class Emitter {
      handlers = new Map<string, ((arg?: unknown) => void)[]>();
      on(ev: string, fn: (arg?: unknown) => void) { this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]); return this; }
      // Like PeerJS's emitter, off() also takes back a once() by the function given to it.
      once(ev: string, fn: (arg?: unknown) => void) { const w = Object.assign((a?: unknown) => { this.off(ev, w); fn(a); }, { fn }); return this.on(ev, w); }
      off(ev: string, fn: (arg?: unknown) => void) {
        this.handlers.set(ev, (this.handlers.get(ev) ?? []).filter((f) => f !== fn && (f as { fn?: unknown }).fn !== fn));
        return this;
      }
      emit(ev: string, arg?: unknown) { for (const f of this.handlers.get(ev) ?? []) f(arg); }
    }
    class Peer extends Emitter {
      id?: string;
      destroyed = false;
      disconnected = false;
      reconnects = 0;
      conns: Emitter[] = [];
      constructor(id?: unknown) {
        super();
        this.id = typeof id === 'string' ? id : undefined;
        window.__peers.push(this);
        setTimeout(() => this.emit('open'));
      }
      connect() { const c = Object.assign(new Emitter(), { open: false, peerConnection: window.__pc(), send() {}, close() {} }); this.conns.push(c); return c; }
      destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('close'); } }
      reconnect() { this.disconnected = false; this.reconnects++; }
    }
    window.__peers = [];
    window.__pc = () => ({
      createDataChannel: () => {
        const ch = Object.assign(new EventTarget(), { readyState: 'connecting', send() {} });
        setTimeout(() => { ch.readyState = 'open'; ch.dispatchEvent(new Event('open')); });
        return ch;
      },
    });
    const lobby = window.kirbyMelee.lobby;
    const newLink = lobby.newLink.bind(lobby);
    lobby.newLink = (role) => {
      const link = newLink(role);
      link.load = async () => { link.onStage('library'); return Peer as unknown as typeof PeerType; };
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
  await page.evaluate(() => window.__peers.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-ABCDE' }));
  await expect(status(page)).toHaveText(/^No game with that code/);
  await expect(status(page)).toHaveClass(/text-error/);

  await expect.poll(() => counted).toContain('online/failed/join/connect/peer-unavailable');
  await expect.poll(() => sentry.find((b) => b.includes('No game with that code')) ?? '', { timeout: 15000 }).not.toBe('');
  const event = sentry.find((b) => b.includes('No game with that code'))!;
  expect(event).toContain('"stage":"connect"');
  expect(event).toContain('"role":"join"');
  expect(event, 'the room code stays out of reports').not.toContain('ABCDE');
});

test('a failed join from an invite link: the room code in the address stays out of the report', async ({ page }) => {
  const { sentry } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await fakePeerJs(page);
  await page.evaluate(() => history.replaceState(null, '', '/?join=QWXYZ&telemetry'));
  await page.evaluate(() => window.kirbyMelee.lobby.open('QWXYZ'));
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-QWXYZ' }));
  await expect.poll(() => sentry.find((b) => b.includes('No game with that code')) ?? '', { timeout: 15000 }).not.toBe('');
  expect(sentry.join('\n')).not.toContain('QWXYZ');
});

test('a direct connection that cannot be made fails at once with what to try', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers.at(-1)!.conns[0].emit('error', { type: 'negotiation-failed', message: 'Negotiation failed.' }));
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
    const p = window.__peers.at(-1)!;
    p.emit('error', { type: 'network', message: 'Lost connection to server.' });
    p.disconnected = true;
    p.emit('disconnected');
  });
  await drop();
  await expect(status(page)).toHaveText(/nobody can join right now. Reconnecting/);
  await expect.poll(() => page.evaluate(() => window.__peers.at(-1)!.reconnects)).toBe(1);
  await page.evaluate(() => window.__peers.at(-1)!.emit('open'));
  await expect(status(page)).toHaveText('Waiting for your opponent to join...');
  expect(await page.evaluate(() => (window.__peers.at(-1) as unknown as { destroyed: boolean }).destroyed), 'still the same room').toBe(false);

  await drop();
  await page.evaluate(() => window.__peers.at(-1)!.emit('error', { type: 'unavailable-id', message: 'taken' }));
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
    const conn = { handlers: new Map<string, ((a?: unknown) => void)[]>(), open: false, peerConnection: window.__pc(),
      on(ev: string, fn: (a?: unknown) => void) { this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]); },
      send() {}, close() {} };
    window.__peers.at(-1)!.emit('connection', conn);
    for (const f of conn.handlers.get('error') ?? []) f({ type: 'negotiation-failed', message: 'failed' });
  });
  await expect(status(page)).toHaveText(/Someone tried to join, but their connection never opened.*Still waiting/);
  await expect(page.locator('#room-code')).toBeVisible();
  // From the host's side a joiner who gave up looks the same as a blocked network: only counted.
  await expect.poll(() => counted).toContain('online/knock-failed/negotiation-failed');
  await page.waitForTimeout(1000);
  expect(sentry.join('\n')).not.toContain('Someone tried to join');
  expect(sentry.join('\n')).not.toContain('JoinError');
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
      const c = { handlers: new Map<string, ((a?: unknown) => void)[]>(), open: false, sent: [] as unknown[], peerConnection: window.__pc(),
        on(ev: string, fn: (a?: unknown) => void) { this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]); },
        emit(ev: string, a?: unknown) { for (const f of this.handlers.get(ev) ?? []) f(a); },
        send(m: unknown) { this.sent.push(m); }, close() {} };
      window.__peers.at(-1)!.emit('connection', c);
      return c;
    };
    const first = knock(); // never opens: they gave up
    const second = knock();
    second.open = true;
    second.emit('open');
    (window as unknown as Record<string, unknown>).__knocks = [first, second];
  });
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __knocks: { sent: unknown[] }[] }).__knocks.map((k) => k.sent[0])))
    .toEqual([undefined, { type: 'welcome', role: 'play' }]);
});
