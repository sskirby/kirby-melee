// The online lockstep (Lockstep in src/net.ts) over a bad network, as one property: whatever is
// lost, late or out of order, whoever stalls, pauses, changes delay or drifts, both players end in
// the same fight. The TLA+ models (tla/) check the design in every order of events, for matches of
// a few ticks; this runs the code itself, resends and real worlds included, on a sample of longer ones. (Not long enough for
// the guest to run out of the keys it keeps: test/net.test.ts covers that.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check, seldom } from './property.ts';
import { calm, ships } from './arena.ts';
import { World } from '../src/sim.ts';
import { Lockstep, unpackInput } from '../src/net.ts';
import { hashWorld, saveWorld } from '../src/netstate.ts';
import { isReceived, type NetMessage } from '../src/protocol.ts';

/** One frame on one side, and what the network does with the keys it sends. */
interface Frame {
  who: 0 | 1;
  /** Ticks it tries to play (0: a hidden tab, or a slow frame). */
  ticks: number;
  /** Held keys, packed. */
  keys: number;
  /** Its keys message (the guest's keys, or the host's word on what was played) is lost. */
  lose: boolean;
  /** Frames its keys message takes beyond the usual, so that later ones can overtake it. */
  late: number;
  /** What this side sends on the ordered channel (fingerprints, resyncs, snapshots) is held up from now on, or let through again. */
  hold?: boolean;
  ask?: 'pause' | 'resume';
  /** A new input delay to aim for (the guest's, in the game). */
  retune?: number;
  /** The guest's world drifts by a hair. (Nothing if this is the host's frame.) */
  drift?: boolean;
}
interface Match { delay: number; hashEvery: number; frames: Frame[] }

const frame: fc.Arbitrary<Frame> = fc.record({
  who: fc.constantFrom(0 as const, 1 as const),
  ticks: fc.oneof({ weight: 6, arbitrary: fc.integer({ min: 0, max: 3 }) }, { weight: 1, arbitrary: fc.constant(30) }),
  keys: fc.nat(31),
  lose: fc.boolean(),
  late: fc.nat(8),
  hold: seldom(fc.boolean(), 12),
  ask: seldom(fc.constantFrom('pause' as const, 'resume' as const), 25),
  retune: seldom(fc.integer({ min: 1, max: 30 }), 10),
  drift: seldom(fc.constant(true), 30),
});
const match: fc.Arbitrary<Match> = fc.record({
  delay: fc.integer({ min: 1, max: 14 }),
  hashEvery: fc.integer({ min: 1, max: 40 }),
  frames: fc.array(frame, { minLength: 1, maxLength: 150, size: 'max' }),
});

/** Frames a keys message takes at best. */
const LATENCY = 2;
/** A message as the other side reads it: only what JSON keeps. */
const wire = <T>(m: T): T => JSON.parse(JSON.stringify(m)) as T;

function play({ delay, hashEvery, frames }: Match): void {
  let now = 0;
  let current = frames[0];
  /** On the way to each side: keys messages, and the ordered channel, which `held` stops. */
  const keys: { at: number; m: NetMessage }[][] = [[], []];
  const ordered: NetMessage[][] = [[], []];
  const held = [false, false];
  let drifts = 0;
  /** Both players' keys at each tick, as each side played them. */
  const played: [number, number][][] = [[], []];
  /** Ticks found the same on both sides so far. */
  let compared = 0;

  const sides = ([0, 1] as const).map((me) => {
    const lock = new Lockstep({ world: new World(calm, [ships[2], ships[5]], { seed: 7 }), me, delayTicks: delay, hashEvery, send: (m) => {
      if (m.type !== 'in' && m.type !== 'ticks') ordered[1 - me].push(wire(m));
      else if (!current.lose) keys[1 - me].push({ at: now + LATENCY + current.late, m: wire(m) });
    } });
    lock.onTick = (t, p1, p2) => { assert.equal(t, played[me].length, 'a tick played twice, or passed over'); played[me].push([p1, p2]); };
    return lock;
  });
  const [host, guest] = sides;

  const step = (f: Frame) => {
    current = f;
    now++;
    const me = f.who, side = sides[me];
    if (f.hold !== undefined) held[1 - me] = f.hold;
    const due = keys[me].filter((q) => q.at <= now).sort((a, b) => a.at - b.at).map((q) => q.m);
    keys[me] = keys[me].filter((q) => q.at > now);
    for (const m of [...held[me] ? [] : ordered[me].splice(0), ...due]) { assert.ok(isReceived(m)); side.receive(m); }
    if (f.ask) side.request = f.ask;
    if (f.retune) side.retune(f.retune);
    if (f.drift && side === guest && guest.tick > 0) { guest.world.ships[0].x += 1e-6; drifts++; }
    for (let i = 0; i < f.ticks; i++) if (!side.advance(unpackInput(f.keys))) break;
    side.flush();

    for (; compared < Math.min(host.tick, guest.tick); compared++) assert.deepEqual(played[1][compared], played[0][compared], `other keys at tick ${compared}`);
    assert.ok(guest.tick <= host.tick, 'the guest played a tick before the host');
    assert.ok(host.tick <= guest.tick + 121 + guest.delayTicks + 30, 'the host left the guest behind');
  };
  frames.forEach(step);

  // The network recovers. Both play on to the same tick, far enough to compare fingerprints and to
  // get over a drift, then send what is left.
  held.fill(false);
  const end = host.tick + 2 * hashEvery + 60;
  const good = (who: 0 | 1, ticks: number) => step({ who, ticks, keys: 0, lose: false, late: 0 });
  for (let i = 0; i < 400 && (host.tick < end || guest.tick < end); i++) for (const who of [0, 1] as const) good(who, Math.max(0, Math.min(4, end - sides[who].tick)));
  for (let i = 0; i < 12; i++) for (const who of [0, 1] as const) good(who, 0);

  assert.deepEqual([host.tick, guest.tick], [end, end], 'stuck');
  assert.deepEqual([guest.paused, guest.pausedBy], [host.paused, host.pausedBy], 'not paused alike, or by whom');
  assert.ok(!guest.awaitingSnapshot, 'still waiting for a snapshot');
  assert.equal(hashWorld(guest.world), hashWorld(host.world), 'different worlds');
  // (The fingerprint leaves some of the world out.)
  assert.deepEqual(wire(saveWorld(guest.world)), wire(saveWorld(host.world)));
  assert.ok(guest.resyncs <= drifts, `${guest.resyncs} resyncs for ${drifts} drifts`);
  assert.deepEqual([host.acked, guest.acked], [host.tick, guest.scheduledTo], 'ticks or keys the other side never said it has');
  assert.equal(host.theirsTo, guest.scheduledTo);
  assert.ok(!host.owesAck && !guest.owesAck, 'would go on sending for ever');
}

test('lockstep: any mix of loss, delay, reordering, stalls, pauses, retunes and drift ends in the same fight', () => check(match, play));
