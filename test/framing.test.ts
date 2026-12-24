// What the camera shows, which the simulation also uses to tell what is out of sight (src/framing.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { Arena } from '../src/arena.ts';
import { edgeSpot, follow, followSight, followWorld, newSight, outOfSight, screenSpots, WIDEST, type View } from '../src/framing.ts';
import { config, ships, weightless } from './arena.ts';
import type { Point } from '../src/entities.ts';
import type { CameraConfig } from '../src/types.ts';
import { makeRng } from '../src/util.ts';
import { playerCameras } from './cameras.ts';

test('screen spots: where things show on a window, the arena\'s y up the screen, and a copy across each wrapped edge in sight', () => {
  const arena = new Arena(1600, 1000);
  // 400 arena units tall on a 800 x 200 window: half a pixel a unit, 800 units across.
  const view = { x: 700, y: 0, h: 400 };
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: 700, y: 100, r: 20 }]), [{ x: 400, y: 50, r: 10 }]);
  // Just past the right edge of the arena: its copy shows to the right of the middle.
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: -750, y: 0, r: 20 }]), [{ x: 475, y: 100, r: 10 }]);
  // Out of sight above the window: no spot, unless its edge reaches in.
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: 700, y: 230, r: 20 }]), []);
  assert.equal(screenSpots(arena, view, 800, 200, [{ x: 700, y: 210, r: 20 }]).length, 1);
  // A view as wide as the arena sees a thing at its edge at both sides of the screen.
  const wide = { x: 0, y: 0, h: 500 };
  const both = screenSpots(arena, wide, 1600, 500, [{ x: 790, y: 0, r: 20 }]).map((s) => s.x).sort((a, b) => a - b);
  assert.deepEqual(both, [-10, 1590]);
});

test('a pointer to what is out of view sits at the edge of the window, on the line to it the short way round', () => {
  const arena = new Arena(4800, 2700), view = { x: 2000, y: 0, h: 800 };
  const at = (x: number, y: number) => edgeSpot(arena, view, 1600, 800, { x, y, r: 20 });
  assert.equal(at(2700, 300), null, 'in view');
  // Each as [across, down, the way it points: along x, along y (down)].
  const pointer = (x: number, y: number) => { const s = at(x, y)!; return [s.x, s.y, Math.cos(s.angle), Math.sin(s.angle)].map((v) => Math.round(v) + 0); };
  // Off to the right, across the arena's edge: it is nearer that way.
  assert.deepEqual(pointer(-1600, 0), [1520, 400, 1, 0]);
  assert.deepEqual(pointer(600, 0), [80, 400, -1, 0]);
  // Above, it stays clear of the players' panels.
  assert.deepEqual(pointer(2000, 900), [800, 165, 0, -1]);
  // And of the sound button, below.
  assert.deepEqual(pointer(2000, -900), [800, 725, 0, 1]);
  // A phone's panels are smaller, and leave it less room.
  const phone = edgeSpot(arena, view, 800, 300, { x: 2000, y: 900, r: 20 })!;
  assert.ok(phone.y >= 85 && phone.y <= 95, `${phone.y}`);
});

/** One ship just destroyed at `wreck`, the other at `from` flying off at `vx`, `vy`, and the players' cameras on them. */
function kill(wreck: Point, from: Point, vx: number, vy: number) {
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
  const [winner, loser] = w.ships;
  Object.assign(winner, from, { vx, vy });
  Object.assign(loser, wreck, { vx: 0, vy: 0 });
  w.sight = newSight(w.arena, w.ships, w.camera);
  const cameras = playerCameras(w);
  w.damageShip(loser, 999);
  /** Play on until the result, checking after every step. */
  const untilResult = (check: (when: string) => void) => {
    for (let i = 0; i < 10 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      if (w.over) return;
      check(`${w.time.toFixed(2)} s after the death`);
    }
    assert.fail('no result');
  };
  return { w, winner, loser, cameras, untilResult };
}

test('the place a ship died stays on screen until the result, and so does the survivor', () => {
  // Along the arena, and up it from one side of the wreck to the other, where the short way between them flips.
  for (const [from, vx, vy] of [[{ x: -1000, y: 1000 }, -400, 0], [{ x: -1000, y: -200 }, 0, -300]] as const) {
    const { w, winner, loser, cameras, untilResult } = kill({ x: -1000, y: 1000 }, from, vx, vy);
    untilResult((when) => {
      assert.deepEqual(cameras.missing(loser).filter((a) => a < 3), [], `the wreck, ${when}`); // (a 32:9 window is too low to hold the second)
      assert.deepEqual(cameras.missing(winner), [], `the survivor, ${when}`);
      assert.ok(!outOfSight(w.arena, w.sight, loser), `the simulation follows the same cameras, ${when}`);
    });
  }
});

test('once the result shows, the camera closes in on the survivor', () => {
  const { w, winner, loser, cameras, untilResult } = kill({ x: -1000, y: 1000 }, { x: -1000, y: 1000 }, -400, 0);
  untilResult(() => {});
  for (let i = 0; i < 2 / w.dt; i++) { w.step([]); cameras.follow(); }
  assert.deepEqual(cameras.missing(winner), []);
  assert.ok(cameras.missing(loser).length === 5 && outOfSight(w.arena, w.sight, loser), 'the wreck is out of view');
});

test('where a window can\'t hold a wreck and the survivor, the survivor stays on screen', () => {
  // Too far apart for a 3:4 window, then for a 32:9 one.
  for (const from of [{ x: 1200, y: 500 }, { x: -1000, y: -750 }]) {
    const { winner, cameras, untilResult } = kill({ x: -1000, y: 500 }, from, 0, 0);
    let steps = 0;
    untilResult((when) => { if (steps++ > 60) assert.deepEqual(cameras.missing(winner), [], when); }); // (the camera has a second to reach it: no window showed it while both lived)
  }
});

test('a survivor flying far from a wreck: it stays on screen, and no window shows anything the simulation takes to be out of sight', () => {
  for (const [from, vx, vy] of [
    [{ x: 0, y: 1200 }, 0, 300], [{ x: 0, y: 1200 }, 0, 420], [{ x: 0, y: 1340 }, 0, 500], [{ x: 0, y: 1200 }, 0, 550], [{ x: 2300, y: 0 }, 500, 0],
  ] as const) {
    const { w, winner, cameras, untilResult } = kill({ x: 0, y: 0 }, from, vx, vy);
    let steps = 0;
    untilResult((when) => {
      assert.deepEqual(cameras.beyondSight(), [], `from ${from.x}, ${from.y}, ${when}`);
      if (steps++ > 60) assert.deepEqual(cameras.missing(winner), [], `the survivor from ${from.x}, ${from.y}, ${when}`);
    });
    for (let i = 0; i < 2 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      assert.deepEqual(cameras.beyondSight(), [], `from ${from.x}, ${from.y}, ${(i * w.dt).toFixed(2)} s after the result`);
    }
  }
});

test('a ship dying just as the short way between the two flips: every camera still swings the same way round', () => {
  // `flown`: steps before the death. The short way flips in the last of them, or in the one before.
  for (const [x, y, vx, vy] of [[0, 1347, 0, 300], [2397, 0, 300, 0]]) for (const flown of [2, 3]) {
    const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
    const [winner, loser] = w.ships;
    Object.assign(winner, { x, y, vx, vy });
    Object.assign(loser, { x: 0, y: 0, vx: 0, vy: 0 });
    w.sight = newSight(w.arena, w.ships, w.camera);
    const cameras = playerCameras(w);
    for (let i = 1; i < flown; i++) { w.step([]); cameras.follow(); }
    w.step([]);
    w.damageShip(loser, 999); // before the screen shows this step
    cameras.follow();
    for (let i = 0; i < 4 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      assert.deepEqual(cameras.beyondSight(), [], `from ${x}, ${y}, killed after ${flown} steps, ${(i * w.dt).toFixed(2)} s on`);
    }
  }
});

test('when the short way between the ships flips, the camera zooms out to hold both, smoothly, then settles', () => {
  // Flying apart until the other way round is shorter: across the arena, then up it.
  for (const [x, y, vx, vy] of [[2250, 0, 300, 0], [0, 1250, 0, 300]]) {
    const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
    Object.assign(w.ships[0], { x: 0, y: 0, vx: 0, vy: 0 });
    Object.assign(w.ships[1], { x, y, vx, vy });
    w.sight = newSight(w.arena, w.ships, w.camera);
    const cameras = playerCameras(w), height = () => cameras.heightOn(16 / 9);
    const start = height();
    let lost = 0, tallest = 0;
    for (let i = 0; i < 3 / w.dt; i++) {
      const before = height();
      w.step([]);
      cameras.follow();
      assert.ok(height() < before * 1.02, 'no jump');
      tallest = Math.max(tallest, height());
      if (w.ships.some((s) => cameras.missing(s).includes(16 / 9))) lost += w.dt;
      assert.deepEqual(cameras.beyondSight(), []);
    }
    assert.ok(tallest > start * 1.2, `zoomed out from ${start} to ${tallest}`);
    assert.ok(lost < 0.3, `a ship was off screen for ${lost.toFixed(2)} s`);
    assert.ok(height() < start * 1.02, `settled at ${height()}, from ${start}`);
  }
});

test('whatever a ship jumps to, no window sees past the simulation\'s two, and one drawn at 30 frames a second hardly', () => {
  const { width, height } = config.arena, arena = new Arena(width, height), cam = config.render.camera, rng = makeRng(5);
  const somewhere = () => ({ x: (rng() - 0.5) * width, y: (rng() - 0.5) * height });
  for (let n = 0; n < 60; n++) {
    const pair = [0, 1].map((id) => ({ id, ...somewhere(), r: 30, alive: true, vx: (rng() - 0.5) * 900, vy: (rng() - 0.5) * 900 }));
    const sight = newSight(arena, pair, cam);
    const views = [3 / 4, 4 / 3, 16 / 9, 21 / 9, 2.8, 32 / 9].flatMap((aspect) => [1, 4].map((every) => {
      const view = { x: 0, y: 0, h: 0 };
      follow(view, arena, pair, cam, aspect, 0, true);
      return { aspect, every, view };
    }));
    for (let i = 1; i <= 3 * 120; i++) {
      for (const s of pair) arena.place(s, s.x + s.vx / 120, s.y + s.vy / 120);
      if (i === 60) Object.assign(pair[0], somewhere());
      followSight(sight, arena, pair, cam, 1 / 120);
      for (const { aspect, every, view } of views) {
        if (i % every) continue;
        follow(view, arena, pair, cam, aspect, every / 120);
        const { x, y, h } = view, w = h * aspect;
        const when = `jump ${n}, step ${i}, a ${aspect.toFixed(2)} window drawn every ${every}`;
        if (every === 1) {
          assert.ok(Math.abs(arena.dx(sight.wide, view)) + w / 2 <= sight.wide.h * WIDEST / 2 + 1e-6, when);
          assert.ok(Math.abs(arena.dy(sight.square, view)) + h / 2 <= sight.square.h / 2 + 1e-6, when);
        }
        for (const edge of [{ x: x - w / 2, y }, { x: x + w / 2, y }, { x, y: y - h / 2 }, { x, y: y + h / 2 }]) assert.ok(!outOfSight(arena, sight, { ...edge, r: 0 }), when);
      }
    }
  }
});

test('when one of four is lost, the camera keeps all of the others in view', () => {
  const w = new World(weightless, ships.slice(0, 4), { seed: 1 }), view = { x: 0, y: 0, h: 0 }, aspect = 2.17;
  const at = [[-1488, -1090], [2201, 874], [-1042, 805], [702, 256]];
  w.ships.forEach((s, i) => Object.assign(s, { x: at[i][0], y: at[i][1], vx: 0, vy: 0 }));
  w.sight = newSight(w.arena, w.ships, w.camera);
  followWorld(view, w, w.camera, aspect, 0, true);
  const outOfView = () => w.ships.filter((s) => s.alive && !screenSpots(w.arena, view, 1085, 500, [s]).length).map((s) => s.player);
  assert.deepEqual(outOfView(), []);
  w.damageShip(w.ships[0], 999);
  for (let i = 0; i < 1.4 / w.dt; i++) {
    w.step([]);
    followWorld(view, w, w.camera, aspect, w.dt);
    assert.deepEqual(outOfView(), [], `${w.time.toFixed(2)} s after`);
  }
});

test('with a wreck in view the way to each ship stays the one it was, whoever comes into the list or leaves it', () => {
  const arena = new Arena(4800, 2700), cam = config.render.camera, view: View = { x: 0, y: 0, h: 0 };
  const at = (id: number, x: number, alive = true) => ({ id, x, y: 0, r: 30, alive });
  const look = (...things: ReturnType<typeof at>[]) => { follow(view, arena, things, cam, 2, 1 / 60); return view.ways!.map((w) => Math.round(w.x)); };
  assert.deepEqual(look(at(1, 0), at(2, 500), at(3, 2300)), [0, 500, 2300]);
  // Ship 3 flies on past half the arena's width, with 2 a wreck. And then a gate takes the wreck's place.
  assert.deepEqual(look(at(1, 0), at(2, 500, false), at(3, -2400)), [0, 500, 2400]);
  assert.deepEqual(look(at(1, 0), at(3, -2300), at(4, -2200), at(5, 0, false)), [0, 2500, -2200, 0]);
  // From another first ship they are other ways altogether.
  assert.deepEqual(look(at(4, -2200), at(3, -2300), at(5, 0, false)), [0, -100, 2200]);
});

test('the camera keeps to its settings: any margin round still ships, and no zoom at all with a follow speed of 0', () => {
  const arena = new Arena(config.arena.width, config.arena.height), aspect = 16 / 9;
  const pair = [0, 1].map((i) => ({ id: i, x: 0, y: i * 900, r: 30, alive: true }));
  const settle = (view: View, cam: CameraConfig) => { for (let i = 0; i < 5 * 60; i++) follow(view, arena, pair, cam, aspect, 1 / 60); };
  for (const margin of [0, 100, 200]) {
    const cam = { ...config.render.camera, margin }, view = { x: 0, y: 0, h: 0 };
    follow(view, arena, pair, cam, aspect, 0, true);
    settle(view, cam);
    assert.ok(Math.abs(view.h - (960 + 2 * margin)) < 1e-6, `margin ${margin}: ${view.h}`);
  }
  const fixed = { ...config.render.camera, followSpeed: 0 }, view = { x: 0, y: 0, h: 0 };
  follow(view, arena, pair, fixed, aspect, 0, true);
  const { h } = view;
  pair[1].x = 2000;
  settle(view, fixed);
  assert.equal(view.h, h);
});
