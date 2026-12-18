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

import type { DataConnection, Peer as PeerType, PeerError } from 'peerjs';
import { saveWorld, loadWorld, hashWorld, type WorldState } from './netstate.ts';
import type { World } from './sim.ts';
import type { Input, NetConfig } from './types.ts';

/**
 * A message from the other browser. It can send anything, so every field is
 * checked before use: the index signature keeps that honest.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type NetMessage = { type?: unknown; [field: string]: any };
type Send = (msg: NetMessage) => void;
type Snapshot = { n: number; s: WorldState; p?: unknown };

/** Bumped whenever the messages below change, so old and new builds refuse to play each other. */
export const PROTOCOL_VERSION = 6; // 2: team battles; 3: random ship; 4: the host sends its config tweaks to the guest; 5: third-wave zones and walls in snapshots; 6: shared pause

/** Ticks of input history kept, so a resync can replay from the host's snapshot. */
const HISTORY_TICKS = 1200;

const BITS: Record<keyof Input, number> = { thrust: 1, left: 2, right: 4, primary: 8, secondary: 16 };
const BIT_ENTRIES = Object.entries(BITS) as [keyof Input, number][];
/** Extra input bits, outside the ship's controls: a player asks for the match to pause or resume. */
const PAUSE_BIT = 32, RESUME_BIT = 64;
const ALL_BITS = 127;

export function packInput(input: Input): number {
  let b = 0;
  for (const [k, bit] of BIT_ENTRIES) if (input[k]) b |= bit;
  return b;
}

export function unpackInput(b: number): Input {
  const out = {} as Input;
  for (const [k, bit] of BIT_ENTRIES) out[k] = (b & bit) !== 0;
  return out;
}

/** FNV-1a of a string: used to check both players loaded the same game and ship config. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

export class Lockstep {
  /** The match, freshly built from the shared seed. */
  world: World;
  /** 0 = host (player 1), 1 = guest (player 2). */
  me: number;
  them: number;
  /** How far ahead local input is scheduled. */
  delayTicks: number;
  /** Ticks between world comparisons. */
  hashEvery: number;
  send: Send;
  /** Ticks simulated so far. */
  tick = 0;
  /** Per player: tick -> packed input. */
  inputs: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];
  outbox: number[] = [];
  /** Tick of outbox[0]. */
  outStart: number;
  /** Guest: tick -> own fingerprint. */
  myHashes = new Map<number, number>();
  /** Guest: tick -> host fingerprint. */
  hostHashes = new Map<number, number>();
  awaitingSnapshot = false;
  pendingSnapshot: Snapshot | null = null;
  resyncs = 0;
  lastRemoteTick = 0;
  replaying = false;
  /**
   * Either player can pause the match. The request travels as an input bit,
   * so both sides stop (and resume) on the same tick. While paused, ticks keep
   * counting so inputs keep flowing, but the world doesn't move.
   */
  paused = false;
  /** Who paused or resumed last: 0 host, 1 guest, -1 nobody yet. */
  pausedBy = -1;
  /** What this player asks for with their next input: pause, resume, or nothing. */
  request: 'pause' | 'resume' | null = null;
  /** Called (not during a resync replay) when the match pauses or resumes. */
  onPause: () => void = () => {};

  constructor({ world, me, delayTicks, hashEvery, send }: { world: World; me: number; delayTicks: number; hashEvery: number; send: Send }) {
    this.world = world;
    this.me = me;
    this.delayTicks = Math.max(1, delayTicks);
    this.hashEvery = Math.max(1, hashEvery);
    this.send = send;
    this.them = 1 - me;
    for (let t = 0; t < this.delayTicks; t++) { this.inputs[0].set(t, 0); this.inputs[1].set(t, 0); }
    this.outStart = this.delayTicks;
  }

  /** Try to simulate one tick. `local` is this player's input right now. Returns false while waiting on the other player. */
  advance(local: Input): boolean {
    const t = this.tick + this.delayTicks;
    if (!this.inputs[this.me].has(t)) {
      const ask = this.request === 'pause' ? PAUSE_BIT : this.request === 'resume' ? RESUME_BIT : 0;
      this.request = null;
      this.inputs[this.me].set(t, packInput(local) | ask);
      this.outbox.push(this.inputs[this.me].get(t)!);
    }
    if (!this.inputs[this.them].has(this.tick)) return false;
    this.stepOnce();
    return true;
  }

  stepOnce(): void {
    const t = this.tick;
    const ins = [this.inputs[0].get(t)!, this.inputs[1].get(t)!];
    // A request only changes anything if the match isn't already that way, so both players asking at once is fine.
    const flip = ins.findIndex((b) => (b & (this.paused ? RESUME_BIT : PAUSE_BIT)) !== 0);
    if (flip >= 0) {
      this.paused = !this.paused;
      this.pausedBy = flip;
      if (!this.replaying) this.onPause();
    }
    if (!this.paused) this.world.step([unpackInput(ins[0]), unpackInput(ins[1])]);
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
  flush(): void {
    if (!this.outbox.length) return;
    this.send({ type: 'in', t: this.outStart, b: this.outbox, at: this.tick });
    this.outStart += this.outbox.length;
    this.outbox = [];
  }

  /** How many ticks the other player is behind us (roughly; includes network delay). */
  get lead(): number { return this.tick - this.lastRemoteTick; }

  /** Handle a lockstep message; false if it is not one. */
  receive(msg: NetMessage): boolean {
    switch (msg.type) {
      case 'in':
        // Only whole tick numbers and input bit masks are taken from the other side.
        if (!Number.isInteger(msg.t) || !Array.isArray(msg.b)) return true;
        // ...and only for ticks near ours, so a flood can't pile up inputs that are never pruned.
        if (msg.t < this.tick - HISTORY_TICKS || msg.t + msg.b.length > this.tick + 2 * this.delayTicks + HISTORY_TICKS) return true;
        msg.b.forEach((b: unknown, i: number) => this.inputs[this.them].set(msg.t + i, Number.isInteger(b) ? (b as number) & ALL_BITS : 0));
        if (Number.isInteger(msg.at)) this.lastRemoteTick = msg.at;
        return true;
      case 'hash':
        // Only the host sends fingerprints, for ticks near the guest's.
        if (this.me !== 1 || !this.nearTick(msg.t) || !Number.isInteger(msg.h)) return true;
        this.hostHashes.set(msg.t, msg.h);
        this.compareHashes(msg.t);
        return true;
      case 'resync':
        if (this.me === 0) { this.flush(); this.send({ type: 'snap', n: this.tick, s: saveWorld(this.world), p: this.paused }); }
        return true;
      case 'snap':
        // Only the guest takes a snapshot, and only the one it asked for after a mismatch.
        if (this.me !== 1 || !this.awaitingSnapshot || this.pendingSnapshot || !this.nearTick(msg.n) || !msg.s || typeof msg.s !== 'object') return true;
        if (msg.n <= this.tick) this.applySnapshot(msg as Snapshot);
        else this.pendingSnapshot = msg as Snapshot;
        return true;
      default:
        return false;
    }
  }

  /** A tick close enough to ours to be honest: within the kept input history either way. */
  nearTick(t: unknown): t is number {
    return typeof t === 'number' && Number.isInteger(t) && t >= this.tick - HISTORY_TICKS + 1 && t <= this.tick + HISTORY_TICKS;
  }

  compareHashes(t: number): void {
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
  applySnapshot({ n, s, p }: Snapshot): void {
    this.pendingSnapshot = null;
    this.awaitingSnapshot = false;
    this.myHashes.clear(); this.hostHashes.clear();
    this.resyncs++;
    const now = this.tick;
    const w = this.world;
    const onEvent = w.onEvent, events = w.events.length;
    w.onEvent = undefined;
    loadWorld(w, s);
    const wasPaused = this.paused;
    this.paused = p === true;
    this.tick = n;
    this.replaying = true;
    while (this.tick < now) this.stepOnce();
    this.replaying = false;
    w.events.length = events;
    w.onEvent = onEvent;
    if (this.paused !== wasPaused) this.onPause();
  }
}

/** One connection to one other player, through a PeerJS broker. */
export class NetLink {
  net: NetConfig;
  peer: PeerType | null = null;
  conn: DataConnection | null = null;
  /** The connection that took the seat, while it is still opening. */
  seat: DataConnection | null = null;
  onMessage: (msg: NetMessage) => void = () => {};
  onClose: () => void = () => {};

  constructor(net: NetConfig) {
    this.net = net;
  }

  async load(): Promise<typeof PeerType> {
    // Its own chunk of the build, loaded only when someone plays online, so offline play never needs it.
    const { Peer } = await import('peerjs');
    return Peer;
  }

  newCode(): string {
    const { roomCodeAlphabet: abc, roomCodeLength: n } = this.net;
    let code = '';
    const rnd = crypto.getRandomValues(new Uint32Array(n));
    for (let i = 0; i < n; i++) code += abc[rnd[i] % abc.length];
    return code;
  }

  normalizeCode(code: unknown): string {
    return String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  /** Register a room code with the broker. Resolves with the code; `onConnected` fires when someone joins. */
  async host(onConnected: () => void): Promise<string> {
    const Peer = await this.load();
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = this.newCode();
      try {
        this.peer = await this.openPeer(Peer, this.net.roomPrefix + code);
      } catch (err) {
        if ((err as PeerError<string>)?.type === 'unavailable-id') continue; // someone else has that code: roll again
        throw err;
      }
      this.peer.on('connection', (conn: DataConnection) => {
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
  async join(rawCode: unknown): Promise<string> {
    const code = this.normalizeCode(rawCode);
    if (!code) throw new Error('Type the room code your friend sees.');
    const Peer = await this.load();
    this.peer = await this.openPeer(Peer);
    const conn = this.peer.connect(this.net.roomPrefix + code, { reliable: true, serialization: 'json' });
    await this.attach(conn);
    return code;
  }

  openPeer(Peer: typeof PeerType, id?: string): Promise<PeerType> {
    return new Promise((resolve, reject) => {
      const peer = id ? new Peer(id, this.net.peerjs) : new Peer(this.net.peerjs);
      const timer = setTimeout(() => { peer.destroy(); reject(new Error('The matchmaking server did not answer.')); }, this.net.connectTimeoutSeconds * 1000);
      peer.once('open', () => { clearTimeout(timer); resolve(peer); });
      peer.once('error', (err) => { clearTimeout(timer); peer.destroy(); reject(err); });
    });
  }

  attach(conn: DataConnection): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Could not reach the other player. A strict firewall can block direct connections.')), this.net.connectTimeoutSeconds * 1000);
      this.peer!.on('error', (err) => {
        clearTimeout(timer);
        if (err?.type === 'peer-unavailable') reject(new Error('No game with that code. Check it, or ask your friend to host again.'));
        else if (!this.conn?.open) reject(err);
      });
      conn.on('open', () => {
        clearTimeout(timer);
        this.conn = conn;
        resolve();
      });
      conn.on('data', (data) => {
        if (this.conn !== conn) return;
        const msg = data as NetMessage;
        if (msg?.type === 'full') { reject(new Error('That game already has two players.')); return; }
        this.onMessage(msg);
      });
      conn.on('close', () => { if (this.conn === conn) { this.conn = null; this.onClose(); } });
      conn.on('error', () => {});
    });
  }

  send(msg: NetMessage): void {
    if (this.conn?.open) this.conn.send(msg);
  }

  close(): void {
    const conn = this.conn;
    this.conn = null; // a deliberate close is not reported through onClose
    try { conn?.close(); } catch { /* already gone */ }
    try { this.peer?.destroy(); } catch { /* already gone */ }
    this.peer = null;
  }
}
