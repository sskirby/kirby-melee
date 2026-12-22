import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { MAX_BODIES, World } from '../src/sim.ts';
import { Lockstep, SPECTATOR, inputDelayFor, packInput, unpackInput } from '../src/net.ts';
import { saveWorld, loadWorld, hashWorld } from '../src/netstate.ts';
import { readJson, randomInputs } from './helpers.ts';
import { makeRng } from '../src/util.ts';
import { headingOff, steerToward } from '../src/touch.ts';
import { normAngle, turnIn } from '../src/angles.ts';
import type { NetMessage } from '../src/protocol.ts';
import type { Input } from '../src/types.ts';

const { game, ships } = await loadConfig(readJson);

test('input packing round-trips', () => {
  const next = randomInputs(1);
  for (let i = 0; i < 50; i++) { const inp = next(); assert.deepEqual(unpackInput(packInput(inp)), inp); }
});

/**
 * Two Locksteps joined by a fake network that delivers each message `latency` frames later. Keys
 * ('in') travel as on their own channel, which keeps no order and never resends: `lose` says
 * whether to lose the nth key message each way, and `jitter` adds up to that many frames more
 * to each (so they overtake each other).
 */
function pair({ latency = 3, delayTicks = 12, hashEvery = 60, lose = (_n: number, _from: number): boolean => false, jitter = 0, maxBodies = Infinity } = {}) {
  const queues: { at: number; m: NetMessage }[][] = [[], []];
  const keysSent = [0, 0];
  const rng = makeRng(99);
  let frame = 0;
  const mk = (me: 0 | 1) => {
    const world = new World(game, [ships[2], ships[5]], { seed: 77, maxBodies });
    return new Lockstep({ world, me, delayTicks, hashEvery, send: (m: NetMessage) => {
      let at = frame + latency;
      if (m.type === 'in') {
        if (lose(keysSent[me]++, me)) return;
        at += Math.floor(rng() * (jitter + 1));
      }
      const q = queues[1 - me];
      // In order of arrival (a message that left later but travels faster goes first).
      let i = q.length;
      while (i > 0 && q[i - 1].at > at) i--;
      q.splice(i, 0, { at, m: JSON.parse(JSON.stringify(m)) });
    } });
  };
  const sides = [mk(0), mk(1)];
  const inputs = [randomInputs(5), randomInputs(6)];
  /** Each side's input delay to retune toward every frame, as OnlineSession.step does (null: leave it). */
  const targets: (number | null)[] = [null, null];
  /** Frames in which each side had to wait on the other before playing all its ticks. */
  const stalls = [0, 0];
  /** Sides whose match is over: they play no more, but still send what the other may lack (Game.frame). */
  const over = [false, false];
  const run = (frames: number, ticksPerFrame = 2) => {
    for (let f = 0; f < frames; f++, frame++) {
      sides.forEach((s, i) => {
        while (queues[i].length && queues[i][0].at <= frame) s.receive(queues[i].shift()!.m);
        if (over[i]) { s.flush(); return; }
        if (targets[i] != null) s.retune(targets[i]!);
        let k = 0;
        for (; k < ticksPerFrame; k++) if (!s.advance(inputs[i]())) break;
        if (k < ticksPerFrame) stalls[i]++;
        s.flush();
      });
    }
  };
  /** Deliver every message still on its way. */
  const land = () => sides.forEach((s, i) => { while (queues[i].length) s.receive(queues[i].shift()!.m); });
  return { sides, run, targets, stalls, land, over, keysSent };
}

/** Step whichever side is behind (it already holds both players' inputs for those ticks) until both are level. */
function catchUp(a: Lockstep, b: Lockstep) {
  while (a.tick !== b.tick) {
    const behind = a.tick < b.tick ? a : b;
    assert.ok(behind.inputs[0].has(behind.tick) && behind.inputs[1].has(behind.tick));
    behind.stepOnce();
  }
}

test('lockstep keeps both worlds identical despite latency', () => {
  const { sides, run } = pair({ latency: 5 });
  run(600);
  const [h, g] = sides;
  assert.ok(h.tick > 1000 && g.tick > 1000);
  catchUp(h, g);
  assert.equal(hashWorld(g.world), hashWorld(h.world));
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0, 'no drift, so no resync');
});

test('each player retuning its own input delay mid-match keeps both worlds identical', () => {
  const { sides, run, targets, land } = pair({ latency: 4 });
  const [h, g] = sides;
  run(100);
  targets[1] = 30; // the guest's delay grows...
  run(100);
  assert.equal(g.delayTicks, 30);
  targets[0] = 20; targets[1] = 3; // ...then shrinks, while the host's grows
  run(20);
  assert.ok(g.delayTicks > 3 && g.delayTicks < 30, 'shrinking takes a tick a frame');
  run(200);
  assert.deepEqual([h.delayTicks, g.delayTicks], [20, 3]);
  g.request = 'pause';
  run(30);
  assert.ok(h.paused && g.paused, 'pausing still works');
  h.request = 'resume';
  run(30);
  assert.ok(!h.paused && !g.paused);
  run(100);
  land(); // the one further ahead may be past what the other has sent yet, with delays this different
  catchUp(h, g);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0);
});

test('a longer input delay rides out lag that stalls the usual one', () => {
  // 12 frames each way at 2 ticks a frame: a 400 ms round trip at 60 frames a second, more than 12 ticks each covers.
  const short = pair({ latency: 12 });
  short.run(600);
  assert.ok(short.stalls[0] > 100 && short.stalls[1] > 100, `stalls: ${short.stalls}`);
  const tuned = pair({ latency: 12 });
  tuned.targets[0] = tuned.targets[1] = 26;
  tuned.run(100); // the first inputs were sent at the starting delay
  tuned.stalls.fill(0);
  tuned.run(500);
  assert.deepEqual(tuned.stalls, [0, 0]);
});

test('a lost key message is made up for by the next frame\'s, so losing one in five never stalls the game', () => {
  const { sides, run, stalls, land } = pair({ latency: 3, lose: (n) => n % 5 === 2 });
  run(600);
  const [h, g] = sides;
  assert.ok(h.tick > 1000 && g.tick > 1000, `ticks played: ${h.tick}, ${g.tick}`);
  assert.deepEqual(stalls, [0, 0]);
  land();
  catchUp(h, g);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
});

test('keys lost and overtaking each other at random still give both players the same fight', () => {
  const r = makeRng(5);
  const { sides, run, targets, land } = pair({ latency: 2, jitter: 5, lose: () => r() < 0.3 });
  run(300);
  targets[0] = 20; targets[1] = 4; // the delays change while it happens
  run(300);
  const [h, g] = sides;
  assert.ok(h.tick > 800 && g.tick > 800, `ticks played: ${h.tick}, ${g.tick}`);
  land();
  // What is still unacknowledged goes again on the next frame: one more, with nothing lost, lands it all.
  sides.forEach((s) => s.flush());
  land();
  catchUp(h, g);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0);
});

test('keys the other side has are not sent again: each message stays short', () => {
  const sizes: number[] = [];
  const { sides, run } = pair({ latency: 3 });
  const send = sides[0].send;
  sides[0].send = (m) => { if (m.type === 'in') sizes.push(m.b.length); send(m); };
  run(300);
  // A round trip is 6 frames (12 ticks) and the delay 12 ticks: about 24 ticks are ever unacknowledged.
  assert.ok(Math.max(...sizes) <= 30, `longest: ${Math.max(...sizes)}`);
});

test('after the match ends, the last keys are sent until the other side has them, and then both go quiet', () => {
  let ended = Infinity;
  // The host's match ends, and its next five keys messages are lost: the guest still lacks its last keys.
  const { sides, run, over, keysSent } = pair({ latency: 3, lose: (n, from) => from === 0 && n >= ended && n < ended + 5 });
  run(100);
  const [h, g] = sides;
  over[0] = true;
  ended = keysSent[0];
  run(30);
  assert.ok(keysSent[0] > ended + 5, 'the host kept sending');
  assert.ok(g.tick >= h.tick, `the guest played to the host's end (${g.tick} of ${h.tick})`);
  over[1] = true; // the guest reached it too
  run(20);
  const quiet = [...keysSent];
  run(30);
  assert.deepEqual(keysSent, quiet, 'nothing more to say once each has the other\'s keys');
});

test('keys from another duel, or acknowledging keys never sent, are ignored', () => {
  const { sides, run } = pair();
  run(50);
  const [h] = sides;
  const before = { acked: h.acked, theirsTo: h.theirsTo, inputs: [...h.inputs[1]] };
  // The last duel started at tick 0 too, so its late keys look near enough to this one's.
  h.receive({ type: 'in', w: (h.seed + 7919) >>> 0, t: h.theirsTo, b: [31, 31, 31], at: h.tick, ack: h.scheduledTo });
  h.receive({ type: 'in', w: h.seed, t: h.theirsTo, b: [31, 31, 31], at: h.tick, ack: h.scheduledTo + 5 });
  assert.deepEqual({ acked: h.acked, theirsTo: h.theirsTo, inputs: [...h.inputs[1]] }, before);
});

test('a longer delay carries the held keys through the gap; a shorter one skips a tick and still sends every frame\'s keys', () => {
  const world = new World(game, [ships[2], ships[5]], { seed: 77 });
  const sent: number[][] = [];
  const lock = new Lockstep({ world, me: 0, delayTicks: 4, hashEvery: 60, send: (m) => { if (m.type === 'in') sent.push(m.b); } });
  const keys = (k: Partial<Input>): Input => ({ thrust: false, left: false, right: false, primary: false, secondary: false, ...k });
  const play = (k: Partial<Input>) => { lock.inputs[1].set(lock.tick, 0); assert.ok(lock.advance(keys(k))); };
  lock.request = 'pause';
  play({ thrust: true }); // tick 4: thrust, asking to pause
  lock.retune(7);
  play({ left: true }); // tick 1 + 7 = 8; 5-7 carry on thrusting, without asking to pause again
  lock.flush();
  const THRUST = packInput(keys({ thrust: true })), LEFT = packInput(keys({ left: true }));
  assert.deepEqual(sent, [[THRUST | 32, THRUST, THRUST, THRUST, LEFT]]);
  assert.equal(lock.scheduledTo, 9);
  lock.retune(2);
  assert.equal(lock.delayTicks, 6, 'a tick at a time');
  lock.retune(2);
  assert.equal(lock.delayTicks, 6, 'not again before the skip (no tick played in between)');
  play({ right: true }); // tick 2 + 6 = 8 is already scheduled: nothing new
  assert.equal(lock.scheduledTo, 9);
  play({ right: true }); // tick 3 + 6 = 9
  lock.receive({ type: 'in', w: lock.seed, t: lock.tick, b: [], at: 0, ack: 9 }); // the other side has had the first lot
  lock.flush();
  assert.deepEqual(sent[1], [packInput(keys({ right: true }))]);
  lock.retune(2);
  assert.equal(lock.delayTicks, 5);
  lock.retune(1000);
  assert.ok(lock.delayTicks <= 600, 'never past MAX_DELAY_TICKS');
});

test('on a screen that plays one tick a frame, a shrinking delay still sends keys at least every other frame', () => {
  const world = new World(game, [ships[2], ships[5]], { seed: 77 });
  const lock = new Lockstep({ world, me: 0, delayTicks: 30, hashEvery: 60, send: () => {} });
  let run = 0, longest = 0;
  for (let f = 0; f < 200; f++) {
    lock.retune(6);
    lock.inputs[1].set(lock.tick, 0);
    const before = lock.scheduledTo;
    assert.ok(lock.advance({ thrust: f % 2 === 0, left: false, right: false, primary: false, secondary: false }));
    lock.flush();
    run = lock.scheduledTo === before ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  assert.equal(lock.delayTicks, 6);
  assert.equal(longest, 1, 'never two frames in a row without sending keys');
});

test('the input delay covers half the slowest round trip plus a margin, within limits', () => {
  const net = { minInputDelayMs: 50, maxInputDelayMs: 300, delayMarginMs: 30 };
  const dt = 1 / 120;
  assert.equal(inputDelayFor(172, net, dt), 14); // 86 + 30 = 116 ms
  assert.equal(inputDelayFor(20, net, dt), 6); // at least 50 ms
  assert.equal(inputDelayFor(5000, net, dt), 36); // at most 300 ms
  assert.equal(inputDelayFor(20, net, game.physics.timestep), 6, 'the limits to the nearest tick (the timestep is not exactly 1/120 s)');
});

test('a guest that drifts is corrected from the host', () => {
  const { sides, run } = pair({ latency: 4 });
  run(200);
  sides[1].world.ships[0].x += 0.001; // simulate a floating-point difference on the guest
  run(400);
  assert.equal(sides[1].resyncs, 1);
  const [h, g] = sides;
  catchUp(h, g);
  assert.equal(hashWorld(g.world), hashWorld(h.world));
});

type Drive = (sides: Lockstep[], run: (frames: number) => void) => void;

/** A guest past the host's world from `n` (taken after `before`), which it has asked for and not had yet. */
function awaitingSnapshot({ before = () => {}, after = () => {} }: { before?: Drive; after?: Drive } = {}) {
  const { sides, run, land } = pair({ latency: 4 });
  run(200);
  before(sides, run);
  const [host, guest] = sides;
  const snap = { type: 'snap' as const, n: host.tick, s: JSON.parse(JSON.stringify(saveWorld(host.world))), p: host.paused, by: host.pausedBy };
  guest.awaitingSnapshot = true;
  after(sides, run);
  run(100);
  land();
  catchUp(host, guest);
  return { host, guest, snap };
}

test('the moments a guest replays after a resync make no sound or explosions', () => {
  const { host, guest, snap } = awaitingSnapshot();
  const heard: unknown[] = [];
  const listen = (e: unknown) => { heard.push(e); };
  guest.world.onEvent = listen;
  guest.world.events.length = 0;
  guest.world.events.push({ type: 'over', winner: null }); // one not yet drawn
  // Something to hear and see in the replayed ticks, whatever the players did in them.
  snap.s.ships[0].crew = 0;
  guest.receive(snap);
  assert.equal(guest.resyncs, 1);
  assert.equal(guest.tick, host.tick);
  assert.notEqual(hashWorld(guest.world), hashWorld(host.world), 'the snapshot was taken');
  assert.deepEqual(heard, []);
  assert.deepEqual(guest.world.events, [{ type: 'over', winner: null }]);
  assert.equal(guest.world.onEvent, listen, 'and listens again');
});

test('a pause pressed after the snapshot a guest is put right from survives it, and is not announced again', () => {
  const { host, guest, snap } = awaitingSnapshot({ after: ([, g], run) => { g.request = 'pause'; run(30); } });
  assert.deepEqual([snap.p, guest.paused], [false, true]);
  let told = 0;
  guest.onPause = () => { told++; };
  guest.receive(snap);
  assert.equal(guest.resyncs, 1);
  assert.deepEqual([guest.paused, guest.pausedBy, told], [true, 1, 0]);
  assert.equal(hashWorld(guest.world), hashWorld(host.world));
});

test('a guest put right while the match is paused stays paused, and the world still', () => {
  const { host, guest, snap } = awaitingSnapshot({ before: ([h], run) => { h.request = 'pause'; run(30); } });
  assert.ok(snap.p && guest.tick > snap.n, 'paused ticks to replay');
  guest.world.ships[0].x += 1;
  let told = 0;
  guest.onPause = () => { told++; };
  guest.receive(snap);
  assert.deepEqual([guest.resyncs, guest.paused, guest.pausedBy, told], [1, true, 0, 0]);
  assert.equal(hashWorld(guest.world), hashWorld(host.world));
  assert.deepEqual(JSON.parse(JSON.stringify(saveWorld(guest.world))), snap.s, 'nothing has moved since');
});

test('a snapshot is only taken by a guest that asked for one', () => {
  const { sides, run } = pair();
  run(100);
  const [h, g] = sides;
  const crews = (s: Lockstep) => s.world.ships.map((ship) => ship.crew);
  const tampered = (from: Lockstep) => {
    const s = saveWorld(from.world);
    s.ships[0].crew = 1;
    return { type: 'snap' as const, n: from.tick, s: JSON.parse(JSON.stringify(s)) };
  };
  const hostCrews = crews(h);
  h.receive(tampered(h));
  assert.deepEqual(crews(h), hostCrews, 'the host ignores snapshots');
  assert.equal(h.resyncs, 0);
  const guestCrews = crews(g);
  g.receive(tampered(g));
  assert.deepEqual(crews(g), guestCrews, 'the guest ignores a snapshot it did not ask for');
  g.awaitingSnapshot = true;
  g.receive({ ...tampered(g), n: -1e12 });
  g.receive({ ...tampered(g), n: g.tick + 1e9 });
  assert.equal(g.resyncs, 0, 'ticks far from ours are refused');
  assert.equal(g.pendingSnapshot, null);
});

test('a guest whose keys ran on past the snapshot it asked for asks again, and takes the next', () => {
  const world = new World(game, [ships[2], ships[5]], { seed: 77 });
  const sent: string[] = [];
  const g = new Lockstep({ world, me: 1, delayTicks: 4, hashEvery: 60, send: (m) => sent.push(m.type) });
  const host = new World(game, [ships[2], ships[5]], { seed: 77 });
  const snap = (n: number) => ({ type: 'snap' as const, n, s: JSON.parse(JSON.stringify(saveWorld(host))), p: false });
  const idle: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
  const play = (ticks: number) => { for (let i = 0; i < ticks; i++) { g.inputs[0].set(g.tick, 0); assert.ok(g.advance(idle)); } };
  g.askForSnapshot();
  const asked = g.tick;
  // The host's answer is held up on its reliable channel while the keys keep coming on theirs.
  play(1300);
  sent.length = 0;
  g.receive(snap(asked));
  assert.deepEqual(sent, ['resync'], 'too old to replay from: it asks again');
  assert.ok(g.awaitingSnapshot);
  g.receive(snap(g.tick));
  assert.equal(g.resyncs, 1, 'and takes the newer one');
  assert.ok(!g.awaitingSnapshot);
});

test('a snapshot cannot reach object prototypes', () => {
  const a = new World(game, [ships[2], ships[5]], { seed: 3 });
  for (let t = 0; t < 30; t++) a.step([{}, {}]);
  const s = JSON.parse(JSON.stringify(saveWorld(a)));
  s.ships[0].cd = { $cfg: '__proto__' };
  s.ships[1].cd = JSON.parse('{"__proto__": {"polluted": 1}, "primary": 0, "secondary": 0}');
  loadWorld(a, s);
  assert.notEqual(a.ships[0].cd, Object.prototype);
  assert.equal(a.ships[0].cd, undefined);
  assert.equal((({}) as { polluted?: number }).polluted, undefined);
});

test('inputs and fingerprints far from the current tick are dropped', () => {
  const { sides, run } = pair();
  run(50);
  const [h, g] = sides;
  const before = h.inputs[1].size;
  h.receive({ type: 'in', w: h.seed, t: 1e6, b: new Array(1000).fill(0), at: 0, ack: h.acked });
  h.receive({ type: 'in', w: h.seed, t: 0, b: new Array(100000).fill(0), at: 0, ack: h.acked });
  assert.equal(h.inputs[1].size, before);
  h.receive({ type: 'hash', t: h.tick + 60, h: 1 });
  assert.equal(h.hostHashes.size, 0, 'the host takes no fingerprints');
  g.receive({ type: 'hash', t: 1e9, h: 1 });
  assert.ok(!g.hostHashes.has(1e9));
});

test('either player pauses and resumes both worlds on the same tick', () => {
  const { sides, run } = pair({ latency: 4 });
  const [h, g] = sides;
  let pauses = 0;
  for (const s of sides) s.onPause = () => pauses++;
  run(100);
  g.request = 'pause';
  run(30);
  assert.ok(h.paused && g.paused, 'the guest paused both');
  assert.equal(h.pausedBy, 1);
  catchUp(h, g);
  const frozen = saveWorld(h.world);
  run(100);
  assert.ok(h.paused && g.paused);
  assert.deepEqual(saveWorld(h.world), frozen, 'nothing moves while paused');
  // Both ask to resume at once: still one resume.
  h.request = 'resume'; g.request = 'resume';
  run(30);
  assert.ok(!h.paused && !g.paused);
  assert.equal(pauses, 4, 'each side saw one pause and one resume');
  run(100);
  catchUp(h, g);
  assert.notDeepEqual(saveWorld(h.world), frozen);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0);
});

/** A guest 50 ticks into a duel, both worlds with the limits of an online match, that has asked for the host's world, and that world. */
function awaiting() {
  const { sides, run } = pair({ maxBodies: MAX_BODIES });
  run(25);
  const [host, guest] = sides;
  guest.askForSnapshot();
  return { host, guest, saved: JSON.parse(JSON.stringify(saveWorld(host.world))) as ReturnType<typeof saveWorld> };
}

test('a saved world that is broken, or has far too much in it, is refused as it arrives', () => {
  const bad: Record<string, (s: ReturnType<typeof saveWorld>) => object> = {
    'an empty one': () => ({}),
    'one with nothing in its lists': (s) => ({ ...s, asteroids: [null] }),
    'too many bodies': (s) => ({ ...s, orphans: Array.from({ length: 20_000 }, (_, i) => ({ id: 1000 + i })) }),
    'too many rocks about to come': (s) => ({ ...s, asteroidRespawnTimers: Array(20_000).fill(0) }),
    'a winner from nowhere': (s) => ({ ...s, over: true, winner: 7 }),
    'more ships than the match has': (s) => ({ ...s, ships: [...s.ships, { ...s.ships[0], id: 999 }] }),
    'a ship with an endless list': (s) => ({ ...s, ships: [{ ...s.ships[0], dots: Array(100_000).fill(1) }, s.ships[1]] }),
    'a ship with an endless set': (s) => ({ ...s, ships: [{ ...s.ships[0], dots: { $set: Array(100_000).fill(1) } }, s.ships[1]] }),
  };
  for (const [what, change] of Object.entries(bad)) {
    const { host, guest, saved } = awaiting();
    assert.throws(() => guest.receive({ type: 'snap', n: host.tick, s: change(saved), p: false }), /saved world|null/, what);
  }
});

test('a saved world cannot change what a ship is', () => {
  const { host, guest, saved } = awaiting();
  const cfg = guest.world.ships[1].cfg;
  guest.receive({ type: 'snap', n: host.tick, s: { ...saved, ships: [saved.ships[0], { ...saved.ships[1], cfg: { ...cfg, crew: 1e9 } }] }, p: false });
  assert.equal(guest.world.ships[1].cfg, cfg);
});

test('a ship that can rewind five minutes still has its world saved and loaded', () => {
  const { host, guest } = awaiting();
  host.world.ships[0].trail = Array.from({ length: 6000 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, angle: host.world.ships[0].angle, crew: 1 }) as never);
  guest.receive({ type: 'snap', n: host.tick, s: JSON.parse(JSON.stringify(saveWorld(host.world))), p: false });
  assert.equal(guest.world.ships[0].trail!.length, 6000);
});

test('worlds that take too long to catch up from are given up on, together as well as each', (t) => {
  const { host, guest, saved } = awaiting();
  let clock = 0, perTick = 100;
  t.mock.method(performance, 'now', () => (clock += perTick));
  const take = () => { guest.awaitingSnapshot = true; guest.receive({ type: 'snap', n: host.tick - 5, s: saved, p: false }); };
  assert.doesNotThrow(take, 'under a second');
  assert.throws(() => { for (let i = 0; i < 5; i++) take(); }, /too long/);
  perTick = 0.01;
  guest.replaying = false;
  clock += 60_000;
  assert.doesNotThrow(() => { for (let i = 0; i < 100; i++) take(); }, 'ordinary ones, a minute later');
});

/**
 * A spectator joining a running match: the host's world as it is now, then both
 * players' inputs as the host plays them, and the host's fingerprints, all
 * `latency` frames late. Its resync requests are answered the way OnlineSession does.
 */
function watch(host: Lockstep, at: () => number, latency: number) {
  const inbox: { at: number; m: NetMessage }[] = [];
  const deliver = (m: NetMessage) => inbox.push({ at: at() + latency, m: JSON.parse(JSON.stringify(m)) });
  const world = new World(game, [ships[2], ships[5]], { seed: 77 });
  loadWorld(world, JSON.parse(JSON.stringify(saveWorld(host.world))));
  const spectator = new Lockstep({ world, me: SPECTATOR, delayTicks: host.delayTicks, hashEvery: host.hashEvery, send: (m) => {
    if (m.type === 'resync') deliver({ type: 'snap', n: host.tick, s: saveWorld(host.world), p: host.paused, by: host.pausedBy });
  } });
  spectator.startAt(host.tick, host.paused, host.pausedBy);
  host.onTick = (t, a, b) => deliver({ type: 'feed', t, b: [a, b] });
  const send = host.send;
  host.send = (m) => { send(m); if (m.type === 'hash') deliver(m); };
  /** One frame: take what has arrived, then play up to `ticks` ticks (none while its tab is hidden). */
  const step = (ticks = Infinity) => {
    while (inbox.length && inbox[0].at <= at()) spectator.receive(inbox.shift()!.m);
    for (let k = 0; k < ticks; k++) if (!spectator.advance({ thrust: true, left: true, right: false, primary: true, secondary: true })) break; // its own keys never count
  };
  return { spectator, step };
}

test('a spectator who joins mid-match sees the same fight, and is corrected if it drifts', () => {
  let frame = 0;
  const { sides, run } = pair({ latency: 3 });
  run(150);
  frame = 150;
  const [h, g] = sides;
  const { spectator, step } = watch(h, () => frame, 4);
  const go = (frames: number) => { for (let f = 0; f < frames; f++, frame++) { run(1); step(); } };
  go(300);
  assert.ok(spectator.tick > h.tick - 30, 'keeps up with the host');
  assert.equal(spectator.resyncs, 0);
  spectator.world.ships[1].y += 0.001; // a floating-point difference on the spectator's browser
  go(300);
  assert.equal(spectator.resyncs, 1);
  catchUp(h, g);
  frame += 100; // everything sent has arrived
  step();
  assert.equal(spectator.tick, h.tick);
  assert.equal(hashWorld(spectator.world), hashWorld(h.world));
  assert.deepEqual(saveWorld(spectator.world), saveWorld(h.world));
});

test('a snapshot tells a spectator who missed the pause who paused', () => {
  const { sides, run } = pair({ latency: 3 });
  run(100);
  const { spectator, step } = watch(sides[0], () => 0, 0);
  sides[1].request = 'pause';
  run(30);
  assert.ok(sides[0].paused);
  spectator.askForSnapshot();
  step(0);
  assert.deepEqual([spectator.paused, spectator.pausedBy], [true, 1]);
  // Told again when only who paused has changed: it missed the resume and the other's pause.
  let told = 0;
  spectator.onPause = () => { told++; };
  spectator.pausedBy = 0;
  spectator.askForSnapshot();
  step(0);
  assert.deepEqual([spectator.pausedBy, told], [1, 1]);
  spectator.startAt(sides[0].tick, true, 7);
  assert.equal(spectator.pausedBy, -1, 'only a player can have paused');
});

// Found by the TLA+ model (tla/Lockstep.tla): a hidden tab stops playing but keeps receiving.
test('a spectator whose tab was hidden for a long time jumps back to the match', () => {
  let frame = 0;
  const { sides, run } = pair({ latency: 3 });
  run(50);
  frame = 50;
  const [h, g] = sides;
  const { spectator, step } = watch(h, () => frame, 4);
  const go = (frames: number, ticks: number) => { for (let f = 0; f < frames; f++, frame++) { run(1); step(ticks); } };
  go(50, 30);
  go(2600, 0); // hidden for 5,200 ticks: more than the feed it keeps ahead (4 x 1,200)
  go(200, 30); // back, playing up to 30 ticks a frame like OnlineSession.step
  assert.equal(spectator.resyncs, 1, 'took the host\'s world instead of waiting forever for dropped inputs');
  assert.ok(spectator.tick > h.tick - 30, 'keeps up with the host again');
  catchUp(h, g);
  frame += 100;
  step();
  assert.equal(spectator.tick, h.tick);
  assert.deepEqual(saveWorld(spectator.world), saveWorld(h.world));
});

test('a spectator far behind still takes the snapshot it asked for', () => {
  let frame = 0;
  const { sides, run } = pair({ latency: 3 });
  run(50);
  frame = 50;
  const [h, g] = sides;
  const { spectator, step } = watch(h, () => frame, 4);
  const go = (frames: number, ticks: number) => { for (let f = 0; f < frames; f++, frame++) { run(1); step(ticks); } };
  go(50, 30);
  spectator.world.ships[1].y += 0.001; // drifts...
  go(900, 0); // ...while hidden for 1,800 ticks: more than its input history (1,200)
  go(300, 30); // back: the first fingerprint it checks asks for a snapshot from far ahead
  assert.equal(spectator.resyncs, 1);
  assert.equal(spectator.awaitingSnapshot, false);
  catchUp(h, g);
  frame += 100;
  step();
  assert.equal(spectator.tick, h.tick);
  assert.deepEqual(saveWorld(spectator.world), saveWorld(h.world));
});

test('a spectator ignores player inputs, and takes no feed when it is a player', () => {
  const { sides, run } = pair();
  run(50);
  const [h] = sides;
  const crews = h.world.ships.map((s) => s.crew);
  const before = h.inputs[1].size;
  h.receive({ type: 'feed', t: h.tick, b: [31, 31] });
  assert.equal(h.inputs[1].size, before, 'a player ignores a feed');
  const world = new World(game, [ships[2], ships[5]], { seed: 77 });
  const s = new Lockstep({ world, me: SPECTATOR, delayTicks: 12, hashEvery: 60, send: () => {} });
  s.receive({ type: 'in', w: s.seed, t: 0, b: [31, 31, 31], at: 3, ack: 0 });
  assert.equal(s.advance({ thrust: true, left: false, right: false, primary: true, secondary: false }), false, 'waits for the host, whatever its own keys');
  assert.equal(s.tick, 0);
  s.receive({ type: 'feed', t: 0, b: [1, 0, 1] }); // odd length: not pairs
  assert.equal(s.fed, 0);
  assert.deepEqual(h.world.ships.map((x) => x.crew), crews);
});

test('Lockstep.queuedTurns counts the turns this player has sent that are not played yet', () => {
  const world = new World(game, [ships[2], ships[5]], { seed: 77 });
  const lock = new Lockstep({ world, me: 0, delayTicks: 4, hashEvery: 60, send: () => {} });
  const keys = (k: Partial<Input>): Input => ({ thrust: false, left: false, right: false, primary: false, secondary: false, ...k });
  assert.equal(lock.queuedTurns(), 0); // the first 4 ticks start out empty, for both players
  // Each advance sends our input for 4 ticks ahead, then plays the current tick.
  lock.advance(keys({ left: true })); // plays tick 0; ticks 1-4 still to play: -, -, -, left
  assert.equal(lock.queuedTurns(), 1);
  lock.advance(keys({ left: true })); // plays 1; 2-5: -, -, left, left
  assert.equal(lock.queuedTurns(), 2);
  lock.advance(keys({ right: true, thrust: true })); // plays 2; 3-6: -, left, left, right
  assert.equal(lock.queuedTurns(), 1);
  lock.advance(keys({})); // plays 3; 4-7: left, left, right, -
  assert.equal(lock.queuedTurns(), 1);
  lock.inputs[1].set(4, 0); // the other player's preset empty ticks ran out: their tick 4 arrives
  lock.advance(keys({})); // plays 4: that left is spent; 5-8: left, right, -, -
  assert.equal(lock.queuedTurns(), 0);
});

test('steering from where queued turns leave the ship settles on the stick\'s heading online; ignoring them swings past it', () => {
  // Fly ship 0 toward a heading 2.5 radians away for 400 ticks, 12 ticks of input delay (100 ms),
  // and return how far off the heading it is over the last 100.
  const fly = (countQueued: boolean) => {
    const world = new World(game, [ships[2], ships[5]], { seed: 77 });
    const lock = new Lockstep({ world, me: 0, delayTicks: 12, hashEvery: 60, send: () => {} });
    const ship = world.ships[0], step = turnIn(ship.cfg.turnRate, world.dt);
    const aim = normAngle(ship.angle + 2.5);
    let worst = 0;
    for (let t = 0; t < 400; t++) {
      lock.inputs[1].set(lock.tick + lock.delayTicks, 0); // the other player does nothing
      const off = headingOff(aim, ship.angle, step, countQueued ? lock.queuedTurns() : 0); // as Game.touchAim
      assert.ok(lock.advance({ thrust: false, primary: false, secondary: false, ...steerToward(off, step) }));
      if (t >= 300) worst = Math.max(worst, Math.abs(normAngle(aim - ship.angle)));
    }
    return { worst, step };
  };
  const counted = fly(true), ignored = fly(false);
  assert.ok(counted.worst <= counted.step / 2 + 1e-9, `settles within half a tick's turn (off by ${counted.worst})`);
  assert.ok(ignored.worst > 5 * ignored.step, `without it, it keeps overshooting (off by ${ignored.worst})`);
});
