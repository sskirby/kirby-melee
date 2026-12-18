import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { World } from '../src/sim.js';
import { Lockstep, packInput, unpackInput } from '../src/net.js';
import { saveWorld, loadWorld, hashWorld } from '../src/netstate.js';
import { makeRng } from '../src/util.js';

const readJson = async (p) => JSON.parse(await readFile(new URL(`../${p}`, import.meta.url), 'utf8'));
const { game, ships } = await loadConfig(readJson);

const randomInputs = (seed) => {
  const r = makeRng(seed);
  return () => ({ thrust: r() < 0.6, left: r() < 0.3, right: r() < 0.3, primary: r() < 0.5, secondary: r() < 0.3 });
};

test('input packing round-trips', () => {
  const next = randomInputs(1);
  for (let i = 0; i < 50; i++) { const inp = next(); assert.deepEqual(unpackInput(packInput(inp)), inp); }
});

test('a saved world continues exactly like the original, for every matchup', () => {
  for (let i = 0; i < ships.length; i++) {
    for (let j = 0; j < ships.length; j++) {
      const a = new World(game, [ships[i], ships[j]], { seed: i * 31 + j });
      const b = new World(game, [ships[i], ships[j]], { seed: 999 });
      const p1 = randomInputs(i * 7 + j), p2 = randomInputs(i * 7 + j + 1000);
      const inputs = Array.from({ length: 2400 }, () => [p1(), p2()]);
      for (let t = 0; t < 1200; t++) a.step(inputs[t]);
      loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
      for (let t = 1200; t < 2400; t++) { a.step(inputs[t]); b.step(inputs[t]); }
      assert.equal(hashWorld(b), hashWorld(a), `${ships[i].id} vs ${ships[j].id}`);
      assert.deepEqual(saveWorld(b), saveWorld(a));
    }
  }
});

/** Two Locksteps joined by a fake network that delivers each message `latency` frames later. */
function pair({ latency = 3, delayTicks = 12, hashEvery = 60 } = {}) {
  const queues = [[], []];
  let frame = 0;
  const mk = (me) => {
    const world = new World(game, [ships[2], ships[5]], { seed: 77 });
    return new Lockstep({ world, me, delayTicks, hashEvery, send: (m) => queues[1 - me].push({ at: frame + latency, m: JSON.parse(JSON.stringify(m)) }) });
  };
  const sides = [mk(0), mk(1)];
  const inputs = [randomInputs(5), randomInputs(6)];
  const run = (frames, ticksPerFrame = 2) => {
    for (let f = 0; f < frames; f++, frame++) {
      sides.forEach((s, i) => {
        while (queues[i].length && queues[i][0].at <= frame) s.receive(queues[i].shift().m);
        for (let k = 0; k < ticksPerFrame; k++) if (!s.advance(inputs[i]())) break;
        s.flush();
      });
    }
  };
  return { sides, run };
}

/** Step whichever side is behind (it already holds both players' inputs for those ticks) until both are level. */
function catchUp(a, b) {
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
