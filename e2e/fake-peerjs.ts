// A stand-in for PeerJS that connects for real, through RTCPeerConnections in one page. Only
// the matchmaking server is played here (peers find each other by id in `FakePeer.peers`), and
// PeerJS's DataConnection by `FakeDataConnection`: its own channel, reliable and ordered as
// `reliable: true` makes it, on a real RTCPeerConnection that NetLink can open more channels on.
//
// These classes run in the page, not in the test: `fakePeerJsScript` is their source, for
// page.addInitScript, and puts `FakePeer` and `FakeDataConnection` on the window. (So no
// static fields: the test runner's compiler moves those out of the class, and its source.)

/** PeerJS's event emitter (eventemitter3): on, once, off, emit. */
class Emitter {
  handlers = new Map<string, ((arg?: unknown) => void)[]>();

  on(ev: string, fn: (arg?: unknown) => void) {
    this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]);
    return this;
  }

  once(ev: string, fn: (arg?: unknown) => void) {
    const wrapper = Object.assign((a?: unknown) => { this.off(ev, wrapper); fn(a); }, { fn });
    return this.on(ev, wrapper);
  }

  off(ev: string, fn: (arg?: unknown) => void) {
    this.handlers.set(ev, (this.handlers.get(ev) ?? []).filter((f) => f !== fn && (f as { fn?: unknown }).fn !== fn));
    return this;
  }

  emit(ev: string, arg?: unknown) {
    for (const f of this.handlers.get(ev) ?? []) f(arg);
  }
}

/** PeerJS's DataConnection. */
class FakeDataConnection extends Emitter {
  /** The type of every message sent on PeerJS's own channel, by any connection. */
  static get sentTypes(): string[] { return (window.__fakeSentTypes ??= []); }
  open = false;
  peerConnection = new RTCPeerConnection();
  channel?: RTCDataChannel;

  use(dc: RTCDataChannel) {
    this.channel = dc;
    dc.onopen = () => { this.open = true; this.emit('open'); };
    dc.onmessage = (e) => this.emit('data', JSON.parse(e.data as string));
    dc.onclose = () => this.emit('close');
  }

  send(m: { type: string }) {
    FakeDataConnection.sentTypes.push(m.type);
    this.channel!.send(JSON.stringify(m));
  }

  close() { this.peerConnection.close(); }
}

/** PeerJS's Peer. */
class FakePeer extends Emitter {
  /** The matchmaking server: every peer, by id. */
  static get peers(): Map<string, FakePeer> { return (window.__fakePeers ??= new Map()); }
  id: string;
  destroyed = false;
  disconnected = false;

  constructor(id?: unknown) {
    super();
    this.id = typeof id === 'string' ? id : `anon-${FakePeer.peers.size}`;
    FakePeer.peers.set(this.id, this);
    setTimeout(() => this.emit('open'));
  }

  /** Call peer `to`: it hears of the call first, as with PeerJS, then the offer and answer go between them. */
  connect(to: string) {
    const caller = new FakeDataConnection(), callee = new FakeDataConnection();
    const [a, b] = [caller.peerConnection, callee.peerConnection];
    caller.use(a.createDataChannel('peerjs', { ordered: true }));
    b.ondatachannel = (e) => callee.use(e.channel);
    a.onicecandidate = (e) => { if (e.candidate) void b.addIceCandidate(e.candidate); };
    b.onicecandidate = (e) => { if (e.candidate) void a.addIceCandidate(e.candidate); };
    setTimeout(async () => {
      FakePeer.peers.get(to)!.emit('connection', callee);
      await a.setLocalDescription();
      await b.setRemoteDescription(a.localDescription!);
      await b.setLocalDescription();
      await a.setRemoteDescription(b.localDescription!);
    });
    return caller;
  }

  destroy() { this.destroyed = true; }
  reconnect() {}
}

declare global {
  interface Window {
    FakePeer: typeof FakePeer;
    FakeDataConnection: typeof FakeDataConnection;
    __fakeSentTypes?: string[];
    __fakePeers?: Map<string, FakePeer>;
  }
}

/** The classes above, to run in the page (page.addInitScript). */
export const fakePeerJsScript = `${Emitter}\n${FakeDataConnection}\n${FakePeer}\nwindow.FakePeer = FakePeer;\nwindow.FakeDataConnection = FakeDataConnection;`;
