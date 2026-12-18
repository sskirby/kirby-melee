import { test } from 'node:test';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { Lockstep, packInput, unpackInput } from '../src/net.ts';
import { saveWorld, loadWorld, hashWorld } from '../src/netstate.ts';
import { readJson, randomInputs } from './helpers.ts';
import type { NetMessage } from '../src/protocol.ts';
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
