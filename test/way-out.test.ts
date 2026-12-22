// The arrow out of the central body's well: src/way-out.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { rollTheme } from '../src/theme.ts';
import { normAngle, radians } from '../src/angles.ts';
import { onTheWayOut, wayOut, type Side } from '../src/way-out.ts';
import { byId, config, ships, still } from './arena.ts';
import type { ShipConfig } from '../src/types.ts';

/** `cfg` alone and at rest `gap` above the surface of the biggest black hole on normal hazards. */
function deep(cfg: ShipConfig, gap = 1) {
  const theme = structuredClone(rollTheme(config, 1)), size = config.variety!.centralBodyRadiusMultiplier![1];
  Object.assign(theme.centralBody, { kind: 'planet', radius: config.centralBody.radius * size, mass: config.centralBody.mass * size ** 3 * 1.6 });
  theme.asteroidCount = 0;
  const w = new World(config, [cfg], { seed: 1, theme });
  const [s] = w.ships;
  Object.assign(s, { x: w.centralBody.r + s.r + gap, y: 0, vx: 0, vy: 0, angle: radians(0) });
  return { w, s };
}

test('every ship that follows the arrow gets out of the well', () => {
  const stuck: string[] = [];
  for (const cfg of ships) {
    const { w, s } = deep(cfg);
    let side: Side | undefined, out = false;
    for (let i = 0; i < 40 / w.dt && !out; i++) {
      const way = wayOut(w, s, side);
      side = way?.side;
      // With no arrow, just burn straight up.
      const off = normAngle((way?.heading ?? Math.atan2(s.y, s.x)) - s.angle);
      w.step([{ thrust: way ? onTheWayOut(s, way) : true, left: off > 0.03, right: off < -0.03 }]);
      s.crew = s.crewMax; // scraping the surface on the way doesn't count here
      out = w.arena.distance(s, w.centralBody) > 800;
    }
    if (!out) stuck.push(cfg.id);
  }
  assert.deepEqual(stuck, []);
});

test('the arrow shows only when the ship is not getting out by itself', () => {
  const w = new World(still, [byId('dominion_wedge')], { seed: 1 }), [s] = w.ships;
  const at = (d: number, vx = 0, vy = 0) => { Object.assign(s, { x: d, y: 0, vx, vy }); return wayOut(w, s); };
  assert.ok(at(250));
  assert.equal(at(700), null); // its engine is stronger than the pull there
  assert.equal(at(250, 300, 0), null); // on its way up fast enough
  assert.ok(at(300, -400, 0)); // diving straight at the body
});

test('the arrow points the way the ship circles, and keeps its side when it slows', () => {
  const w = new World(still, [byId('dominion_wedge')], { seed: 1 }), [s] = w.ships;
  Object.assign(s, { x: 250, y: 0, vx: 0, vy: 100 });
  assert.equal(wayOut(w, s)!.side, 1);
  s.vy = -100;
  assert.equal(wayOut(w, s, 1)!.side, -1);
  s.vy = -10;
  assert.equal(wayOut(w, s, 1)!.side, 1);
});
