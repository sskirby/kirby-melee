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
//
// Spectators join the host too. They never send input: the host feeds them
// both players' inputs as each tick is played (Lockstep.onTick, 'feed'), and
// they check fingerprints and take snapshots just as the guest does.

import type { DataConnection, Peer as PeerType, PeerError } from 'peerjs';
import { saveWorld, loadWorld, hashWorld, type WorldState } from './netstate.ts';
import type { World } from './sim.ts';
import { isInt, isReceived, type NetMessage, type Received } from './protocol.ts';
import type { Input, NetConfig } from './types.ts';

type Send = (msg: NetMessage) => void;
type Snapshot = { n: number; s: WorldState; p?: unknown };

/** Ticks of input history kept, so a resync can replay from the host's snapshot. */
const HISTORY_TICKS = 1200;
/**
 * The largest `delayTicks` a match can be configured with. `delayTicks` comes from
 * config (net.inputDelayMs over game.physics.timestep); the host clamps it to this
 * and the guest refuses a start above it. The guest can be up to delayTicks + 1
 * ticks ahead of the host, and a snapshot from the host must still be within its
 * input history, so this must stay below HISTORY_TICKS - 1 (tla/Lockstep.tla
 * checks the protocol).
 */
export const MAX_DELAY_TICKS = 600;

const BITS: Record<keyof Input, number> = { thrust: 1, left: 2, right: 4, primary: 8, secondary: 16 };
const BIT_ENTRIES = Object.entries(BITS) as [keyof Input, number][];
/** Extra input bits, outside the ship's controls: a player asks for the match to pause or resume. */
const PAUSE_BIT = 32, RESUME_BIT = 64;
const ALL_BITS = 127;

/** Lockstep.me for someone watching the match: they play neither ship. */
export const SPECTATOR = 2;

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
  /** 0 = host (player 1), 1 = guest (player 2), SPECTATOR = watching only. */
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
  /** Host: called with both players' packed inputs as each tick is played, for spectators. */
  onTick?: (t: number, p1: number, p2: number) => void;
  /** Spectator: the tick after the last one the host has fed us. */
  fed = 0;

  constructor({ world, me, delayTicks, hashEvery, send }: { world: World; me: number; delayTicks: number; hashEvery: number; send: Send }) {
    this.world = world;
    this.me = me;
    this.delayTicks = Math.max(1, delayTicks);
    this.hashEvery = Math.max(1, hashEvery);
    this.send = send;
    this.them = 1 - me;
    // The first ticks, before anyone's input can arrive, are empty. (A spectator is fed them like any other.)
    if (me !== SPECTATOR) for (let t = 0; t < this.delayTicks; t++) { this.inputs[0].set(t, 0); this.inputs[1].set(t, 0); }
    this.outStart = this.delayTicks;
  }

  get watching(): boolean { return this.me === SPECTATOR; }

  /** Spectator joining a match already under way: the world is at tick `n` (already loaded), paused or not. */
  startAt(n: number, paused: boolean): void {
    this.tick = this.fed = n;
    this.paused = paused;
  }

  /** Spectator: ticks the host has fed us that we haven't played yet. */
  get backlog(): number { return this.fed - this.tick; }

  /** Try to simulate one tick. `local` is this player's input right now. Returns false while waiting on the other player. */
  advance(local: Input): boolean {
    if (this.watching) {
      if (!this.inputs[0].has(this.tick) || !this.inputs[1].has(this.tick)) return false;
      this.stepOnce();
      return true;
    }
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
    if (!this.replaying) this.onTick?.(t, ins[0], ins[1]);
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

  /** This player's turns already scheduled but not yet played: left counts +1, right -1. */
  queuedTurns(): number {
    if (this.watching) return 0;
    let n = 0;
    for (let t = this.tick; t < this.tick + this.delayTicks; t++) {
      const b = this.inputs[this.me].get(t);
      if (b === undefined) continue;
      const i = unpackInput(b);
      n += (i.left ? 1 : 0) - (i.right ? 1 : 0);
    }
    return n;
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
  receive(msg: Received): boolean {
    switch (msg.type) {
      case 'in': {
        // Only whole tick numbers and input bit masks are taken from the other side.
        const { t, b } = msg;
        if (this.watching || !isInt(t) || !Array.isArray(b)) return true;
        // ...and only for ticks near ours, so a flood can't pile up inputs that are never pruned.
        if (t < this.tick - HISTORY_TICKS || t + b.length > this.tick + 2 * this.delayTicks + HISTORY_TICKS) return true;
        b.forEach((bits: unknown, i: number) => this.inputs[this.them].set(t + i, isInt(bits) ? bits & ALL_BITS : 0));
        if (isInt(msg.at)) this.lastRemoteTick = msg.at;
        return true;
      }
      case 'feed': {
        // Spectators only: both players' inputs, in pairs, for ticks we haven't been fed yet.
        const { t, b } = msg;
        if (!this.watching || !isInt(t) || !Array.isArray(b) || b.length % 2) return true;
        if (t < this.tick - HISTORY_TICKS) return true;
        if (t + b.length / 2 > this.tick + 4 * HISTORY_TICKS) {
          // Too far ahead to keep: we have fallen far behind (a hidden tab stops playing but keeps
          // receiving). Dropping these would leave a gap we could never play past, so ask for the
          // host's world instead and jump to it.
          this.askForSnapshot();
          return true;
        }
        for (let i = 0; i < b.length / 2; i++) {
          const bits = [b[2 * i], b[2 * i + 1]];
          bits.forEach((v: unknown, p) => this.inputs[p].set(t + i, isInt(v) ? v & ALL_BITS : 0));
        }
        this.fed = Math.max(this.fed, t + b.length / 2);
        return true;
      }
      case 'hash':
        // Only the host sends fingerprints, for ticks near the guest's (or a spectator's).
        if (this.me === 0 || !this.nearTick(msg.t) || !isInt(msg.h)) return true;
        this.hostHashes.set(msg.t, msg.h);
        this.compareHashes(msg.t);
        return true;
      case 'resync':
        if (this.me === 0) { this.flush(); this.send({ type: 'snap', n: this.tick, s: saveWorld(this.world), p: this.paused }); }
        return true;
      case 'snap': {
        // Only the guest (or a spectator) takes a snapshot, and only the one it asked for after a mismatch.
        const { n } = msg;
        if (this.me === 0 || !this.awaitingSnapshot || this.pendingSnapshot || !msg.s || typeof msg.s !== 'object') return true;
        // Never older than our input history, which the replay on top of it needs.
        if (!isInt(n) || n < this.tick - HISTORY_TICKS + 1) return true;
        // Its state is checked as it loads (netstate.ts). A spectator schedules no input of its own,
        // so it jumps straight to a snapshot ahead of it, however far behind it has fallen; a guest
        // plays on to that tick first (it is never more than the input delay behind the host).
        if (n <= this.tick || this.watching) this.applySnapshot(msg as Snapshot);
        else if (n <= this.tick + HISTORY_TICKS) this.pendingSnapshot = msg as Snapshot;
        return true;
      }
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
    if (!same) this.askForSnapshot();
  }

  /** Guest or spectator: ask the host for its world (once, until it arrives). */
  askForSnapshot(): void {
    if (this.awaitingSnapshot) return;
    this.awaitingSnapshot = true;
    this.send({ type: 'resync' });
  }

  /**
   * Guest: take the host's world from tick n, then replay our own later ticks on top of it, silently.
   * A spectator also jumps forward this way, to a tick it hasn't reached yet.
   */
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
    if (n > now) {
      // Jumping ahead (a spectator): inputs before the snapshot will never be played.
      this.fed = Math.max(this.fed, n);
      for (const m of this.inputs) for (const k of m.keys()) if (k < n) m.delete(k);
    }
    this.replaying = true;
    while (this.tick < now) this.stepOnce();
    this.replaying = false;
    w.events.length = events;
    w.onEvent = onEvent;
    if (this.paused !== wasPaused) this.onPause();
  }
}

/** Carries messages to one other browser: a NetLink, a spectator's connection, or a test's stand-in. */
export interface Channel {
  send(msg: NetMessage): void;
  close(): void;
  onMessage: (msg: Received) => void;
  onClose: () => void;
  /** Host: someone joined after the other player. Return false to turn them away. */
  onSpectator?: ((ch: Channel) => boolean) | null;
}

/** Host: the connection to one spectator. */
export class PeerChannel implements Channel {
  conn: DataConnection;
  closed = false;
  onMessage: (msg: Received) => void = () => {};
  onClose: () => void = () => {};

  constructor(conn: DataConnection) {
    this.conn = conn;
    conn.on('data', (data) => { if (!this.closed && isReceived(data)) this.onMessage(data); });
    conn.on('close', () => { if (!this.closed) { this.closed = true; this.onClose(); } });
    conn.on('error', () => {});
  }

  send(msg: NetMessage): void {
    if (this.conn.open) this.conn.send(msg);
  }

  close(): void {
    this.closed = true; // a deliberate close is not reported through onClose
    try { this.conn.close(); } catch { /* already gone */ }
  }
}

/**
 * The connection to the other player, through a PeerJS broker. The host's
 * NetLink also takes later callers as spectators (onSpectator), each on its
 * own PeerChannel.
 */
export class NetLink implements Channel {
  net: NetConfig;
  peer: PeerType | null = null;
  conn: DataConnection | null = null;
  /** The connection that took the seat, while it is still opening. */
  seat: DataConnection | null = null;
  /** Host: someone joined after the other player. Return false to turn them away. */
  onSpectator: ((ch: Channel) => boolean) | null = null;
  onClose: () => void = () => {};
  #onMessage: ((msg: Received) => void) | null = null;
  /** Messages that arrived before anyone listened (between joining and the session starting). */
  #queue: Received[] = [];
  /** Joining: waiting for the host to say whether we play or watch. */
  #welcome: { resolve: (role: 'play' | 'watch') => void; reject: (err: Error) => void } | null = null;

  constructor(net: NetConfig) {
    this.net = net;
  }

  get onMessage(): (msg: Received) => void { return this.#onMessage ?? (() => {}); }
  set onMessage(fn: (msg: Received) => void) {
    this.#onMessage = fn;
    while (this.#queue.length) fn(this.#queue.shift()!);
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

  /** Register a room code with the broker. Resolves with the code; `onConnected` fires when the other player joins. */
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
        // Everyone after the first caller watches. The first takes the seat as soon as they
        // knock, not when their connection finishes opening, so two quick joiners can't both get in.
        if (this.conn || this.seat) {
          conn.on('open', () => {
            if (this.onSpectator?.(new PeerChannel(conn))) return;
            conn.send({ type: 'full' });
            setTimeout(() => conn.close(), 500);
          });
          return;
        }
        this.seat = conn;
        conn.on('open', () => conn.send({ type: 'welcome', role: 'play' }));
        this.attach(conn).then(() => onConnected(), () => { if (this.seat === conn) this.seat = null; });
      });
      return code;
    }
    throw new Error('Could not get a free room code. Try again.');
  }

  /** Connect to the host with this room code. Resolves once the host says whether we play or watch. */
  async join(rawCode: unknown): Promise<{ code: string; role: 'play' | 'watch' }> {
    const code = this.normalizeCode(rawCode);
    if (!code) throw new Error('Type the room code your friend sees.');
    const Peer = await this.load();
    this.peer = await this.openPeer(Peer);
    const welcome = new Promise<'play' | 'watch'>((resolve, reject) => {
      this.#welcome = { resolve, reject };
      setTimeout(() => reject(new Error('The host did not answer.')), this.net.connectTimeoutSeconds * 1000);
    });
    welcome.catch(() => {}); // reported below, unless connecting fails first
    const conn = this.peer.connect(this.net.roomPrefix + code, { reliable: true, serialization: 'json' });
    await this.attach(conn);
    return { code, role: await welcome };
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
        if (!isReceived(data)) return; // not a message this build knows
        const w = this.#welcome;
        if (w) {
          this.#welcome = null;
          if (data.type === 'welcome') w.resolve(data.role === 'watch' ? 'watch' : 'play');
          else if (data.type === 'full') w.reject(new Error('That game is full.'));
          else w.reject(new Error('You and the host are running different versions of the game. Both reload the page and try again.'));
          return;
        }
        if (this.#onMessage) this.#onMessage(data);
        else this.#queue.push(data);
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
    this.onSpectator = null;
    try { conn?.close(); } catch { /* already gone */ }
    try { this.peer?.destroy(); } catch { /* already gone */ }
    this.peer = null;
  }
}
