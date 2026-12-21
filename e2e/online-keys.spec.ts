// The players' keys go on a WebRTC data channel of their own, on the connection PeerJS opens,
// that never resends and keeps no order; everything else stays on PeerJS's reliable one. Here
// two NetLinks (and a spectator's) connect for real, through RTCPeerConnections in one page;
// only the matchmaking server is played by the test, and PeerJS's DataConnection by a stand-in.
import { test, expect, openGame } from './fixtures.ts';
import type { NetLink } from '../src/net.ts';
import type { NetMessage } from '../src/protocol.ts';

declare global {
  interface Window {
    __links: { host: NetLink; guest: NetLink; spectator: NetLink; got: Record<string, NetMessage[]>; viaPeerJs: string[] };
  }
}

test('keys travel on their own unordered channel that never resends, and nothing else does', async ({ page }) => {
  await openGame(page);
  await page.evaluate(async () => {
    class Emitter {
      handlers = new Map<string, ((arg?: unknown) => void)[]>();
      on(ev: string, fn: (arg?: unknown) => void) { this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]); return this; }
      once(ev: string, fn: (arg?: unknown) => void) { const w = Object.assign((a?: unknown) => { this.off(ev, w); fn(a); }, { fn }); return this.on(ev, w); }
      off(ev: string, fn: (arg?: unknown) => void) {
        this.handlers.set(ev, (this.handlers.get(ev) ?? []).filter((f) => f !== fn && (f as { fn?: unknown }).fn !== fn));
        return this;
      }
      emit(ev: string, arg?: unknown) { for (const f of this.handlers.get(ev) ?? []) f(arg); }
    }
    const viaPeerJs: string[] = [];
    /** PeerJS's DataConnection: its own channel (reliable and ordered, as `reliable: true` makes it) on a real RTCPeerConnection. */
    class Conn extends Emitter {
      open = false;
      peerConnection = new RTCPeerConnection();
      channel?: RTCDataChannel;
      use(dc: RTCDataChannel) {
        this.channel = dc;
        dc.onopen = () => { this.open = true; this.emit('open'); };
        dc.onmessage = (e) => this.emit('data', JSON.parse(e.data as string));
        dc.onclose = () => this.emit('close');
      }
      send(m: { type: string }) { viaPeerJs.push(m.type); this.channel!.send(JSON.stringify(m)); }
      close() { this.peerConnection.close(); }
    }
    const peers = new Map<string, Peer>();
    let n = 0;
    class Peer extends Emitter {
      id: string;
      destroyed = false;
      disconnected = false;
      constructor(id?: unknown) {
        super();
        this.id = typeof id === 'string' ? id : `anon-${n++}`;
        peers.set(this.id, this);
        setTimeout(() => this.emit('open'));
      }
      connect(to: string) {
        const a = new Conn(), b = new Conn();
        a.use(a.peerConnection.createDataChannel('peerjs', { ordered: true }));
        b.peerConnection.ondatachannel = (e) => b.use(e.channel);
        a.peerConnection.onicecandidate = (e) => { if (e.candidate) void b.peerConnection.addIceCandidate(e.candidate); };
        b.peerConnection.onicecandidate = (e) => { if (e.candidate) void a.peerConnection.addIceCandidate(e.candidate); };
        // The other side hears of the call first, as with PeerJS; the offer and answer follow.
        setTimeout(async () => {
          peers.get(to)!.emit('connection', b);
          await a.peerConnection.setLocalDescription();
          await b.peerConnection.setRemoteDescription(a.peerConnection.localDescription!);
          await b.peerConnection.setLocalDescription();
          await a.peerConnection.setRemoteDescription(b.peerConnection.localDescription!);
        });
        return a;
      }
      destroy() { this.destroyed = true; }
      reconnect() {}
    }
    const k = window.kirbyMelee;
    const NetLinkClass = k.lobby.newLink('host').constructor as new (net: typeof k.config.net) => NetLink;
    const make = () => { const l = new NetLinkClass({ ...k.config.net, connectTimeoutSeconds: 5 }); l.load = async () => Peer as never; return l; };
    const host = make(), guest = make(), spectator = make();
    const got: Record<string, NetMessage[]> = { host: [], guest: [], spectator: [] };
    // (OnlineSession's answer to a spectator, in short.)
    host.onSpectator = (ch) => { ch.onMessage = (m) => got.host.push(m as NetMessage); ch.send({ type: 'welcome', role: 'watch' }); return true; };
    const code = await host.host(() => {});
    const joined = await guest.join(code);
    const watching = await spectator.join(code);
    host.onMessage = (m) => got.host.push(m as NetMessage);
    guest.onMessage = (m) => got.guest.push(m as NetMessage);
    window.__links = { host, guest, spectator, got, viaPeerJs };
    if (joined.role !== 'play' || watching.role !== 'watch') throw new Error(`roles: ${joined.role}, ${watching.role}`);
  });

  const keys = await page.evaluate(() => {
    const ch = window.__links.guest.keys!;
    return { label: ch.label, ordered: ch.ordered, maxRetransmits: ch.maxRetransmits, negotiated: ch.negotiated, open: ch.readyState };
  });
  expect(keys).toEqual({ label: 'keys', ordered: false, maxRetransmits: 0, negotiated: true, open: 'open' });

  await page.evaluate(() => {
    const { host, guest, viaPeerJs } = window.__links;
    viaPeerJs.length = 0;
    guest.send({ type: 'in', w: 1, t: 12, b: [1, 2, 3], at: 0, ack: 12 });
    guest.send({ type: 'ping', ts: 7 });
    host.send({ type: 'in', w: 1, t: 12, b: [4], at: 0, ack: 15 });
    host.send({ type: 'hash', t: 60, h: 5 });
  });
  await expect.poll(() => page.evaluate(() => window.__links.got.host.length + window.__links.got.guest.length)).toBe(4);
  const { got, viaPeerJs } = await page.evaluate(() => ({ got: window.__links.got, viaPeerJs: window.__links.viaPeerJs }));
  expect(got.host).toEqual(expect.arrayContaining([{ type: 'in', w: 1, t: 12, b: [1, 2, 3], at: 0, ack: 12 }, { type: 'ping', ts: 7 }]));
  expect(got.guest).toEqual(expect.arrayContaining([{ type: 'in', w: 1, t: 12, b: [4], at: 0, ack: 15 }, { type: 'hash', t: 60, h: 5 }]));
  expect(viaPeerJs.sort(), 'only what is not keys went on PeerJS\'s reliable channel').toEqual(['hash', 'ping']);

  // Only keys are taken from the keys channel.
  await page.evaluate(() => window.__links.guest.keys!.send(JSON.stringify({ type: 'resync' })));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__links.got.host.map((m) => m.type))).not.toContain('resync');
});
