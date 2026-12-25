// What the camera shows, which the simulation also uses to tell what is out of sight (src/framing.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { Arena } from '../src/arena.ts';
import { apart, crowdRoom, duelRoom, edgeSpot, follow, followSight, followWorld, heldBy, newSight, outOfSight, OwnView, phoneRoom, screenSpots, WIDEST, type EdgeRoom, type View } from '../src/framing.ts';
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
});

test('on a phone the pointer to a power-up is right at the edge, but clear of the panels and the pause button', () => {
  const arena = new Arena(4800, 2700), view = { x: 0, y: 0, h: 700 };
  const at = (x: number, y: number, room = duelRoom(true)) => { const s = edgeSpot(arena, view, 734, 343, { x, y, r: 20 }, room)!; return [s.x, s.y].map(Math.round); };
  assert.deepEqual(at(2000, 0), [734 - 40, 172]);
  assert.deepEqual(at(-2000, 0), [40, 172]);
  assert.deepEqual(at(0, -1000), [367, 343 - 24]);
  assert.deepEqual(at(0, 1000), [367, 70], 'under the pause button, which ends at 54');
  // Both panels end at 51, or 71 with a power-up at work, and the pointer is 22 high.
  assert.deepEqual(at(700, 1000)[1], 70);
  assert.deepEqual(at(700, 1000, phoneRoom(duelRoom(true), 'free', true))[1], 88);
  assert.deepEqual(at(0, -1000, phoneRoom(duelRoom(true), 'status', false)), [367, 343 - 75], 'above Leave, for whoever watches');
  // The buttons that change the ship on the practice range end at 98, and the bar of a replay starts 100 from the foot.
  for (const height of [320, 343, 375, 430]) {
    const y = (to: number, room: EdgeRoom) => edgeSpot(arena, view, 667, height, { x: 0, y: to, r: 20 }, room)!.y;
    assert.ok(y(1000, duelRoom(true, true)) - 11 >= 98, `${height}`);
    assert.ok(y(-1000, phoneRoom(duelRoom(true), 'timeline', false)) + 11 <= height - 100, `${height}`);
  }
});

test('in a crowd the pointers keep clear of the boxes in the upper corners and of the sides, on big and small windows', () => {
  const view = { x: 0, y: 0, h: 800 };
  // Each with what a pointer's middle keeps clear of: the boxes at the left and the right, and the sides. (On a phone, to a ship and to a power-up.)
  for (const [width, height, phone, to, left, right, side, teamed] of [
    [1400, 900, false, 'ship', [355, 225], [355, 225], 100], [1280, 720, false, 'power-up', [355, 225], [355, 225], 100],
    [1400, 900, false, 'ship', [355, 270], [355, 270], 100, true], [667, 375, true, 'ship', [180, 154], [180, 154], 20, true], [667, 375, true, 'power-up', [225, 154], [225, 154], 35, true], // (partners in a team, on the same side)
    [667, 375, true, 'ship', [180, 63], [180, 154], 20], [568, 320, true, 'ship', [180, 63], [180, 154], 20], [568, 320, true, 'power-up', [225, 63], [225, 154], 35],
  ] as const) {
    let last: Point | null = null;
    for (let turn = 0; turn <= 360; turn += 0.25) {
      const a = turn / 180 * Math.PI, p = { x: 2000 * Math.cos(a), y: 2000 * Math.sin(a), r: 1 };
      const s = edgeSpot(new Arena(9600, 9600), view, width, height, p, crowdRoom(phone, to, 1, teamed))!;
      const when = `${turn} degrees at ${width} x ${height}: ${s.x}, ${s.y}`, fromSide = Math.min(s.x, width - s.x), [across, down] = s.x < width / 2 ? left : right;
      assert.ok(fromSide >= side && s.y >= 30 && s.y <= height - (phone ? 20 : 60), when);
      assert.ok(fromSide >= across || s.y >= down, when);
      // On the line to it, and never far from where it just was.
      assert.ok(Math.abs((s.x - width / 2) * -p.y - (s.y - height / 2) * p.x) < 1, when);
      assert.ok(!last || Math.hypot(s.x - last.x, s.y - last.y) < 40, when);
      last = s;
    }
  }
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
  assert.deepEqual(look(at(1, 0), at(3, -2300), at(4, -2200), at(5, 0, false)), [0, 2500, 2600, 0]);
  // A gate that comes while there is a wreck is put beside the others, though it is nearer the first ship the other way.
  view.ways = undefined;
  assert.deepEqual(look(at(1, 0), at(2, 1900), at(3, -2300), at(4, 2300)), [0, 1900, 2500, 2300]);
  assert.deepEqual(look(at(1, 0), at(2, 1900), at(3, -2300), at(4, 2300, false), at(5, -1800)), [0, 1900, 2500, 2300, 3000]);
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

/** Four ships at rest at these places, with all that a player's camera is made from. */
function crowd(places: Point[], aspect = 16 / 9) {
  const w = new World(weightless, [ships[0], ships[1], ships[2], ships[3]].slice(0, places.length), { seed: 1 });
  w.ships.forEach((s, i) => Object.assign(s, places[i], { vx: 0, vy: 0 }));
  w.sight = newSight(w.arena, w.ships, w.camera);
  const all: View = { x: 0, y: 0, h: 0 }, own = new OwnView();
  let seat = 0;
  /** Let the cameras follow for a frame. */
  const look = (dt = w.dt, snap = false) => {
    followSight(w.sight, w.arena, w.ships, w.camera, dt, snap);
    followWorld(all, w, w.camera, aspect, dt, snap);
    own.update(all, w.arena, heldBy(w, seat), w.camera, aspect, dt, snap);
  };
  look(0, true);
  /** How far this ship is out of the player's view (below 0: in it). */
  const out = (s: Point) => Math.max(Math.abs(w.arena.dx(own, s)) - own.h * aspect / 2, Math.abs(w.arena.dy(own, s)) - own.h / 2);
  return { w, all, own, look, out, watch: (i: number) => { seat = i; } };
}

test('three ships that are nearest one another across the arena\'s edge are framed there, not from the first one out', () => {
  // The short way from the first goes 1,900 right to one and 1,900 left to the other, which are 1,000 apart across the edge.
  const { all } = crowd([{ x: 0, y: 0 }, { x: 1900, y: 0 }, { x: -1900, y: 0 }]);
  assert.ok(all.h < 1900, `${all.h} high`);
  assert.ok(Math.abs(all.x) > 1300, 'the middle of the two shorter gaps');
});

test('with everyone near, a player in a crowd sees them all; with them far apart no more than the limit, where their own ship is', () => {
  const near = crowd([{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 0, y: 600 }, { x: 900, y: 600 }]);
  assert.deepEqual([near.own.x, near.own.y, near.own.h], [near.all.x, near.all.y, near.all.h]);
  const far = crowd([{ x: -200, y: -850 }, { x: 100, y: 50 }, { x: 0, y: -700 }, { x: 200, y: 850 }]), { w, own, look, out, watch } = far, { maxViewHeight, margin } = w.camera;
  assert.ok(far.all.h > maxViewHeight + 100);
  for (const i of [0, 3]) {
    watch(i);
    look(0, true);
    assert.equal(own.h, maxViewHeight);
    assert.ok(out(w.ships[i]) <= -margin, `ship ${i}`);
    assert.ok(out(w.ships[3 - i]) > 0, 'the one furthest off is not in view');
  }
  const before = { x: own.x, y: own.y, h: own.h };
  own.update(far.all, w.arena, w.ships[0], w.camera, NaN, w.dt); // a window of no size
  assert.deepEqual({ x: own.x, y: own.y, h: own.h }, before);
  watch(-1); // someone who only watches, or whose ships are all lost
  look(0, true);
  assert.equal(own.h, far.all.h);
});

test('a player in a crowd whose own ship is lost keeps its wreck in view, then sees everyone, then their next one\'s gate, never at a jump', () => {
  const { w, all, own, look, out } = crowd([{ x: -1000, y: -1000 }, { x: 1000, y: 200 }, { x: 0, y: -900 }, { x: 1000, y: 1000 }]);
  let most = 0;
  const watch = (seconds: number) => {
    for (let i = 0; i < seconds / w.dt; i++) {
      const was = { x: own.x, y: own.y, h: own.h };
      look();
      most = Math.max(most, w.arena.distance(was, own), Math.abs(own.h - was.h));
    }
  };
  const [lost] = w.ships;
  Object.assign(lost, { alive: false, crew: 0, lostFor: 0.1 });
  watch(1);
  assert.ok(out(lost) < 0);
  lost.lostFor = 2;
  watch(3);
  assert.ok(Math.abs(own.h - all.h) < 5, 'everyone');
  const gate = { id: 99, kind: 'gate', player: 0, x: 1000, y: -1000, r: 60, t: 1.5 } as const;
  w.gates.push(gate);
  watch(2);
  assert.ok(out(gate) < 0);
  assert.equal(heldBy(w, 0)?.id, 99, 'the view stays with the gate');
  assert.equal(heldBy(w, 1)?.id, w.ships[1].id);
  assert.ok(most < 60, `at most ${most} in a step`);
});

test('a player\'s view in a crowd goes smoothly after a ship that jumps, or that flies round behind the middle of the others', () => {
  const { w, own, look, out } = crowd([{ x: 0, y: -900 }, { x: -700, y: 900 }, { x: 0, y: 500 }, { x: 700, y: 900 }]), [s] = w.ships;
  let most = 0;
  const follow = () => { const was = { x: own.x, y: own.y }; look(); most = Math.max(most, w.arena.distance(was, own)); };
  s.x = 1600;
  for (let i = 0; i < 2 / w.dt; i++) follow();
  assert.ok(most < 60, `${most} in a step after a jump`);
  most = 0;
  // Round the arena, both ways at once.
  for (let i = 0; i < 12 / w.dt; i++) {
    s.x = w.arena.shortX(s.x + 450 * w.dt);
    s.y = w.arena.shortY(s.y - 300 * w.dt);
    follow();
    assert.ok(out(s) < 0, `in view, after ${(i * w.dt).toFixed(1)} s`);
  }
  assert.ok(most < 90, `${most} in a step on its way round`);
});

test('a player\'s view keeps up with a fast ship on a screen that draws five frames a second', () => {
  const { w, look, out } = crowd([{ x: 0, y: -900 }, { x: -700, y: 900 }, { x: 0, y: 500 }, { x: 700, y: 900 }]), [s] = w.ships;
  for (let i = 0; i < 40; i++) {
    w.arena.shift(s, 800 * 0.2, 0);
    look(0.2);
    assert.ok(out(s) < 0, `in view, after ${(i * 0.2).toFixed(1)} s`);
  }
});

test('in a crowd nothing near a ship that the view of everyone has not caught up with counts as out of sight, nor on the way there', () => {
  const arena = new Arena(4800, 2700), sight = { wide: { x: 0, y: 0, h: 300 }, square: { x: 0, y: 0, h: 600 } }, ship = { id: 1, x: 2300, y: 1200, r: 30, alive: true };
  const hidden = (x: number, y: number, crowd = [ship]) => outOfSight(arena, sight, { x, y, r: 20 }, crowd, 200);
  assert.ok(hidden(2300, 1200, []));
  for (const [x, y] of [[2300, 1200], [-2300, 1200], [2300, -1300], [1500, 700]]) assert.ok(!hidden(x, y), `${x}, ${y}`);
  assert.ok(hidden(-1500, 0) && hidden(0, -800), 'beyond');
});

const WINDOW = { width: 1600, height: 800 };
test('pointers at the edge that would lie over each other are moved apart: down, or up at the foot of the window', () => {
  const at = (...ys: number[]) => ys.map((y) => ({ x: 80, y }));
  assert.deepEqual(apart(at(300, 310, 300), WINDOW, false).map((p) => p.y), [300, 324, 348]);
  assert.deepEqual(apart(at(725, 725), WINDOW, false).map((p) => p.y), [725, 701], 'clear of the sound button');
  for (const y of [399, 400, 401]) assert.deepEqual(apart(at(y, y), WINDOW, false).map((p) => p.y), [y, y + 24], 'the same way on both sides of the middle');
  assert.deepEqual(apart(at(300), WINDOW, false, { x: 90, y: 295 }).map((p) => p.y), [319], 'and off the one that is there already');
  assert.deepEqual(apart([{ x: 80, y: 300 }, { x: 1400, y: 300 }], WINDOW, false).map((p) => p.y), [300, 300]);
  const near = [{ x: 80, y: 300 }, { x: 130, y: 300 }];
  assert.deepEqual(apart(near, WINDOW, false).map((p) => p.y), [300, 324]);
  assert.deepEqual(apart(near, WINDOW, true).map((p) => p.y), [300, 300], 'only arrows, on a phone');
  assert.deepEqual(apart([near[0], { x: 160, y: 300 }], WINDOW, true, { x: 30, y: 300 }).map((p) => p.y), [324, 300], 'but the one to a power-up has its name');
  assert.deepEqual(apart([{ x: 145, y: 300 }], WINDOW, true, { x: 40, y: 300 }).map((p) => p.y), [324], '...which a long name moves in from the side');
});
