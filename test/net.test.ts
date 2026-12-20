import { test } from 'node:test';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { Lockstep, SPECTATOR, packInput, unpackInput } from '../src/net.ts';
import { saveWorld, loadWorld, hashWorld } from '../src/netstate.ts';
import { readJson, randomInputs } from './helpers.ts';
import { headingOff, steerToward } from '../src/touch.ts';
import { normAngle, turnIn } from '../src/angles.ts';
import type { NetMessage } from '../src/protocol.ts';
import type { Input } from '../src/types.ts';
import type { ReplayResult } from './replay-worker.ts';

const GOLDEN = new URL('./golden/replays.json', import.meta.url);

const { game, ships } = await loadConfig(readJson);

test('input packing round-trips', () => {
  const next = randomInputs(1);
  for (let i = 0; i < 50; i++) { const inp = next(); assert.deepEqual(unpackInput(packInput(inp)), inp); }
});

/** Every matchup replayed once, shared by the two tests below (see replay-worker.ts). */
const replays = (async (): Promise<ReplayResult> => {
  // Every ordered pair of ships with random keys, plus each ship AI vs AI against the next,
  // dealt out to one worker per core.
  const workers = Math.max(1, Math.min(availableParallelism(), 16));
  const shares = Array.from({ length: workers }, () => ({ pairs: [] as [number, number][], aiPairs: [] as [number, number][] }));
  let n = 0;
  for (let i = 0; i < ships.length; i++) for (let j = 0; j < ships.length; j++) shares[n++ % workers].pairs.push([i, j]);
  for (let i = 0; i < ships.length; i++) shares[n++ % workers].aiPairs.push([i, (i + 1) % ships.length]);
  const run = (share: (typeof shares)[number]) => new Promise<ReplayResult>((resolve, reject) => {
    const w = new Worker(new URL('./replay-worker.ts', import.meta.url), { workerData: share });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (code) => reject(new Error(`replay worker exited with code ${code}`)));
  });
  const results = await Promise.all(shares.map(run));
  return { failures: results.flatMap((r) => r.failures), hashes: Object.assign({}, ...results.map((r) => r.hashes)) };
})();
replays.catch(() => {}); // reported by the tests that await it

test('a saved world continues exactly like the original, for every matchup', async () => {
  assert.deepEqual((await replays).failures, []);
});

test('every matchup plays out exactly as recorded', async () => {
  // A refactor must not change a single step of any fight. When a change to the
  // rules, the AI or a ship is meant to change how fights go, record the new
  // fights with `mise run record-replays` and commit test/golden/replays.json.
  const { hashes } = await replays;
  const sorted = Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)));
  if (process.env.RECORD_REPLAYS) {
    await writeFile(GOLDEN, JSON.stringify(sorted, null, 1) + '\n');
    return;
  }
  const recorded = JSON.parse(await readFile(GOLDEN, 'utf8')) as Record<string, number>;
  const changed = Object.keys({ ...recorded, ...sorted }).filter((k) => recorded[k] !== sorted[k]);
  assert.deepEqual(changed, [], `${changed.length} fights no longer play out as recorded. If that is intended, run \`mise run record-replays\`.`);
});

/** Two Locksteps joined by a fake network that delivers each message `latency` frames later. */
function pair({ latency = 3, delayTicks = 12, hashEvery = 60 } = {}) {
  const queues: { at: number; m: NetMessage }[][] = [[], []];
  let frame = 0;
  const mk = (me: 0 | 1) => {
    const world = new World(game, [ships[2], ships[5]], { seed: 77 });
    return new Lockstep({ world, me, delayTicks, hashEvery, send: (m: NetMessage) => queues[1 - me].push({ at: frame + latency, m: JSON.parse(JSON.stringify(m)) }) });
  };
  const sides = [mk(0), mk(1)];
  const inputs = [randomInputs(5), randomInputs(6)];
  const run = (frames: number, ticksPerFrame = 2) => {
    for (let f = 0; f < frames; f++, frame++) {
      sides.forEach((s, i) => {
        while (queues[i].length && queues[i][0].at <= frame) s.receive(queues[i].shift()!.m);
        for (let k = 0; k < ticksPerFrame; k++) if (!s.advance(inputs[i]())) break;
        s.flush();
      });
    }
  };
  return { sides, run };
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
  h.receive({ type: 'in', t: 1e6, b: new Array(1000).fill(0) });
  h.receive({ type: 'in', t: 0, b: new Array(100000).fill(0) });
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
    if (m.type === 'resync') deliver({ type: 'snap', n: host.tick, s: saveWorld(host.world), p: host.paused });
  } });
  spectator.startAt(host.tick, host.paused);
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
  s.receive({ type: 'in', t: 0, b: [31, 31, 31], at: 3 });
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
