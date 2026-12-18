// Online play: two browsers connected peer to peer over WebRTC.
//
// NetLink finds the other player through a PeerJS signalling broker (the
// free public one unless config/net.json names another) using a short room
// code, then carries messages straight between the two browsers.
//
// Lockstep keeps both simulations identical: each side sends only its key
// presses, every key press is scheduled a fixed number of ticks in the
// future, and a tick is simulated only once both players' input for it has
// arrived. The host is player 1 and the authority: once a second the two
// sides compare a fingerprint of the world, and if they disagree (different
// browsers can round floating-point maths differently) the host's world is
// copied to the guest.

import { saveWorld, loadWorld, hashWorld } from './netstate.js';

// PeerJS comes from the CDN as a plain script, pinned to one exact file. The browser
// refuses to run it unless it matches this hash (Subresource Integrity), so a changed
// or compromised CDN file can't run in the game. After changing the version, run
// `mise exec -- node tools/sri.mjs --write` to update the hash.
const PEERJS_SRC = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
const PEERJS_INTEGRITY = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';

let peerJsLoading = null;

/** Load PeerJS once; resolves with its Peer class. */
function loadPeerJs() {
  if (!peerJsLoading) {
    peerJsLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PEERJS_SRC;
      script.integrity = PEERJS_INTEGRITY;
      script.crossOrigin = 'anonymous';
      script.onload = () => (window.peerjs?.Peer ? resolve(window.peerjs.Peer) : reject(new Error('PeerJS loaded but did not define Peer')));
      script.onerror = () => reject(new Error('Could not load the online play library (offline, blocked, or it failed its integrity check)'));
      document.head.appendChild(script);
    });
    peerJsLoading.catch(() => { peerJsLoading = null; }); // let a later attempt try again
  }
  return peerJsLoading;
}

/** Bumped whenever the messages below change, so old and new builds refuse to play each other. */
export const PROTOCOL_VERSION = 5; // 2: team battles; 3: random ship; 4: the host sends its config tweaks to the guest; 5: third-wave zones and walls in snapshots

/** Ticks of input history kept, so a resync can replay from the host's snapshot. */
const HISTORY_TICKS = 1200;

const BITS = { thrust: 1, left: 2, right: 4, primary: 8, secondary: 16 };

export function packInput(input) {
  let b = 0;
  for (const [k, bit] of Object.entries(BITS)) if (input[k]) b |= bit;
  return b;
}

export function unpackInput(b) {
  const out = {};
  for (const [k, bit] of Object.entries(BITS)) out[k] = (b & bit) !== 0;
  return out;
}

/** FNV-1a of a string: used to check both players loaded the same game and ship config. */
export function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

export class Lockstep {
  /**
   * @param {object} o
   * @param {World} o.world       the match, freshly built from the shared seed
   * @param {number} o.me         0 = host (player 1), 1 = guest (player 2)
   * @param {number} o.delayTicks how far ahead local input is scheduled
   * @param {number} o.hashEvery  ticks between world comparisons
   * @param {(msg: object) => void} o.send
   */
  constructor({ world, me, delayTicks, hashEvery, send }) {
    Object.assign(this, { world, me, delayTicks: Math.max(1, delayTicks), hashEvery: Math.max(1, hashEvery), send });
    this.them = 1 - me;
    this.tick = 0;                         // ticks simulated so far
    this.inputs = [new Map(), new Map()];  // per player: tick -> packed input
    for (let t = 0; t < this.delayTicks; t++) { this.inputs[0].set(t, 0); this.inputs[1].set(t, 0); }
    this.outbox = [];
    this.outStart = this.delayTicks;       // tick of outbox[0]
    this.myHashes = new Map();             // guest: tick -> own fingerprint
    this.hostHashes = new Map();           // guest: tick -> host fingerprint
    this.awaitingSnapshot = false;
    this.pendingSnapshot = null;
    this.resyncs = 0;
    this.lastRemoteTick = 0;
  }

  /** Try to simulate one tick. `local` is this player's input right now. Returns false while waiting on the other player. */
  advance(local) {
    const t = this.tick + this.delayTicks;
    if (!this.inputs[this.me].has(t)) {
      this.inputs[this.me].set(t, packInput(local));
      this.outbox.push(this.inputs[this.me].get(t));
    }
    if (!this.inputs[this.them].has(this.tick)) return false;
    this.stepOnce();
    return true;
  }

  stepOnce() {
    const t = this.tick;
    this.world.step([unpackInput(this.inputs[0].get(t)), unpackInput(this.inputs[1].get(t))]);
    this.tick++;
    // Keep a few seconds of history so a resync can replay from the host's snapshot.
    const old = this.tick - HISTORY_TICKS;
    this.inputs[0].delete(old); this.inputs[1].delete(old);

    if (this.pendingSnapshot && this.pendingSnapshot.n === this.tick) this.applySnapshot(this.pendingSnapshot);
    if (this.tick % this.hashEvery === 0 && !this.replaying) {
      const h = hashWorld(this.world);
      if (this.me === 0) this.send({ type: 'hash', t: this.tick, h });
      else { this.myHashes.set(this.tick, h); this.compareHashes(this.tick); }
    }
  }

  /** Send the inputs scheduled since the last flush. Call once per frame. */
  flush() {
    if (!this.outbox.length) return;
    this.send({ type: 'in', t: this.outStart, b: this.outbox, at: this.tick });
    this.outStart += this.outbox.length;
    this.outbox = [];
  }

  /** How many ticks the other player is behind us (roughly; includes network delay). */
  get lead() { return this.tick - this.lastRemoteTick; }

  receive(msg) {
    switch (msg.type) {
      case 'in':
        // Only whole tick numbers and input bit masks are taken from the other side.
        if (!Number.isInteger(msg.t) || !Array.isArray(msg.b)) return true;
        // ...and only for ticks near ours, so a flood can't pile up inputs that are never pruned.
        if (msg.t < this.tick - HISTORY_TICKS || msg.t + msg.b.length > this.tick + 2 * this.delayTicks + HISTORY_TICKS) return true;
        msg.b.forEach((b, i) => this.inputs[this.them].set(msg.t + i, Number.isInteger(b) ? b & 31 : 0));
        if (Number.isInteger(msg.at)) this.lastRemoteTick = msg.at;
        return true;
      case 'hash':
        // Only the host sends fingerprints, for ticks near the guest's.
        if (this.me !== 1 || !this.nearTick(msg.t) || !Number.isInteger(msg.h)) return true;
        this.hostHashes.set(msg.t, msg.h);
        this.compareHashes(msg.t);
        return true;
      case 'resync':
        if (this.me === 0) { this.flush(); this.send({ type: 'snap', n: this.tick, s: saveWorld(this.world) }); }
        return true;
      case 'snap':
        // Only the guest takes a snapshot, and only the one it asked for after a mismatch.
        if (this.me !== 1 || !this.awaitingSnapshot || this.pendingSnapshot || !this.nearTick(msg.n) || !msg.s || typeof msg.s !== 'object') return true;
        if (msg.n <= this.tick) this.applySnapshot(msg);
        else this.pendingSnapshot = msg;
        return true;
      default:
        return false;
    }
  }

  /** A tick close enough to ours to be honest: within the kept input history either way. */
  nearTick(t) {
    return Number.isInteger(t) && t >= this.tick - HISTORY_TICKS + 1 && t <= this.tick + HISTORY_TICKS;
  }

  compareHashes(t) {
    if (!this.myHashes.has(t) || !this.hostHashes.has(t)) return;
    const same = this.myHashes.get(t) === this.hostHashes.get(t);
    this.myHashes.delete(t); this.hostHashes.delete(t);
    for (const k of this.myHashes.keys()) if (k < t) this.myHashes.delete(k);
    for (const k of this.hostHashes.keys()) if (k < t) this.hostHashes.delete(k);
    if (!same && !this.awaitingSnapshot) {
      this.awaitingSnapshot = true;
      this.send({ type: 'resync' });
    }
  }

  /** Guest: take the host's world from tick n, then replay our own later ticks on top of it, silently. */
  applySnapshot({ n, s }) {
    this.pendingSnapshot = null;
    this.awaitingSnapshot = false;
    this.myHashes.clear(); this.hostHashes.clear();
    this.resyncs++;
    const now = this.tick;
    const w = this.world;
    const onEvent = w.onEvent, events = w.events.length;
    w.onEvent = null;
    loadWorld(w, s);
    this.tick = n;
    this.replaying = true;
    while (this.tick < now) this.stepOnce();
    this.replaying = false;
    w.events.length = events;
    w.onEvent = onEvent;
  }
}

/** One connection to one other player, through a PeerJS broker. */
export class NetLink {
  constructor(net) {
    this.net = net;
    this.peer = null;
    this.conn = null;
    this.onMessage = () => {};
    this.onClose = () => {};
  }

  async load() {
    // Loaded only when someone plays online, so offline play never needs the broker library.
    return loadPeerJs();
  }

  newCode() {
    const { roomCodeAlphabet: abc, roomCodeLength: n } = this.net;
    let code = '';
    const rnd = crypto.getRandomValues(new Uint32Array(n));
    for (let i = 0; i < n; i++) code += abc[rnd[i] % abc.length];
    return code;
  }

  normalizeCode(code) {
    return String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  /** Register a room code with the broker. Resolves with the code; `onConnected` fires when someone joins. */
  async host(onConnected) {
    const Peer = await this.load();
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = this.newCode();
      try {
        this.peer = await this.openPeer(Peer, this.net.roomPrefix + code);
      } catch (err) {
        if (err?.type === 'unavailable-id') continue; // someone else has that code: roll again
        throw err;
      }
      this.peer.on('connection', (conn) => {
        // The first caller takes the seat as soon as they knock, not when their
        // connection finishes opening, so two quick joiners can't both get in.
        if (this.conn || this.seat) { conn.on('open', () => { conn.send({ type: 'full' }); setTimeout(() => conn.close(), 500); }); return; }
        this.seat = conn;
        this.attach(conn).then(() => onConnected(), () => { if (this.seat === conn) this.seat = null; });
      });
      return code;
    }
    throw new Error('Could not get a free room code. Try again.');
  }

  /** Connect to the host with this room code. */
  async join(rawCode) {
    const code = this.normalizeCode(rawCode);
    if (!code) throw new Error('Type the room code your friend sees.');
    const Peer = await this.load();
    this.peer = await this.openPeer(Peer);
    const conn = this.peer.connect(this.net.roomPrefix + code, { reliable: true, serialization: 'json' });
    await this.attach(conn);
    return code;
  }

  openPeer(Peer, id) {
    return new Promise((resolve, reject) => {
      const peer = id ? new Peer(id, this.net.peerjs) : new Peer(this.net.peerjs);
      const timer = setTimeout(() => { peer.destroy(); reject(new Error('The matchmaking server did not answer.')); }, this.net.connectTimeoutSeconds * 1000);
      peer.once('open', () => { clearTimeout(timer); resolve(peer); });
      peer.once('error', (err) => { clearTimeout(timer); peer.destroy(); reject(err); });
    });
  }

  attach(conn) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Could not reach the other player. A strict firewall can block direct connections.')), this.net.connectTimeoutSeconds * 1000);
      this.peer.on('error', (err) => {
        clearTimeout(timer);
        if (err?.type === 'peer-unavailable') reject(new Error('No game with that code. Check it, or ask your friend to host again.'));
        else if (!this.conn?.open) reject(err);
      });
      conn.on('open', () => {
        clearTimeout(timer);
        this.conn = conn;
        resolve();
      });
      conn.on('data', (msg) => {
        if (this.conn !== conn) return;
        if (msg?.type === 'full') { reject(new Error('That game already has two players.')); return; }
        this.onMessage(msg);
      });
      conn.on('close', () => { if (this.conn === conn) { this.conn = null; this.onClose(); } });
      conn.on('error', () => {});
    });
  }

  send(msg) {
    if (this.conn?.open) this.conn.send(msg);
  }

  close() {
    const conn = this.conn;
    this.conn = null; // a deliberate close is not reported through onClose
    try { conn?.close(); } catch { /* already gone */ }
    try { this.peer?.destroy(); } catch { /* already gone */ }
    this.peer = null;
  }
}
