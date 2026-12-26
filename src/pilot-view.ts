// What a guest pilot (src/guest-pilot.ts) is told: about the match before it starts, and about the fight each time it
// decides. pilots/PILOTS.md explains every field to whoever writes one, so change the two together.
//
// Everything is a plain copy, as it goes into the pilot's sandbox as JSON. A pilot is told what a player can see and
// nothing else: no seeds, and no cloaked enemy, unless it is as near as the computer pilot needs to notice one.

import { toRadians, times, type Radians } from './angles.ts';
import { CLOAK_SPOTTING_RANGE } from './ai.ts';
import { statMultiplier } from './sim/ships.ts';
import type { World } from './sim.ts';
import type { Moving, Point, Ship } from './entities.ts';

/** Places and speeds to a hundredth, angles and times to a thousandth: plenty to fly by, and far less to read. */
const hundredth = (n: number) => Math.round(n * 100) / 100;
const thousandth = (n: number) => Math.round(n * 1000) / 1000;

/** What a pilot is told before the match starts. */
export function matchInfo(world: World, seat: number, rules: { stepsPerDecision: number; seconds: number }) {
  const { game } = world, about = ({ cfg: { model: _model, ai: _ai, ...ship } }: Ship) => ship;
  const slingshot = game.centralBody.slingshot;
  return {
    ship: about(world.ships[seat]),
    enemyShip: about(world.ships[1 - seat]),
    arena: { width: world.arena.width, height: world.arena.height },
    step: world.dt,
    stepsPerDecision: rules.stepsPerDecision,
    seconds: rules.seconds,
    gravitySoftening: game.physics.gravitySoftening,
    slingshot: slingshot ? { ...slingshot } : null,
  };
}

/** What a pilot sees now, from its seat (its place in World.ships). */
export function pilotView(world: World, seat: number) {
  const me = world.ships[seat], enemy = world.ships[1 - seat];
  const { arena } = world;
  // Each thing is given at its copy nearest to the pilot's own ship, so the pilot can subtract places and forget that the arena wraps.
  const place = (p: Point) => ({ x: hundredth(me.x + arena.dx(me, p)), y: hundredth(me.y + arena.dy(me, p)) });
  const moving = (m: Moving) => ({ ...place(m), vx: hundredth(m.vx), vy: hundredth(m.vy) });
  const mine = (owner: Ship) => owner.side === me.side;
  const ship = (s: Ship) => ({
    ...moving(s), r: s.r, angle: thousandth(s.angle),
    crew: s.crew, energy: hundredth(s.energy),
    thrust: hundredth(s.cfg.thrust * statMultiplier(s, 'thrustMultiplier')),
    maxSpeed: hundredth(s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier')),
    turnRate: thousandth(times(toRadians(s.cfg.turnRate), statMultiplier(s, 'turnMultiplier'))),
    ready: { primary: s.cd.primary <= 0, secondary: s.cd.secondary <= 0 },
    shield: thousandth(Math.max(s.shield, 0)), invulnerable: thousandth(Math.max(s.invuln, 0)), cloak: thousandth(Math.max(s.cloak, 0)),
    buff: s.buff ? thousandth(s.buff.t) : 0, charging: s.charging ? thousandth(s.charging.t) : null, mode: s.mode,
    inverted: thousandth(s.status.invert), scrambled: thousandth(s.status.scramble), frozen: thousandth(s.status.freeze), shutdown: thousandth(s.status.shutdown),
  });
  const seen = enemy.alive && (enemy.cloak <= 0 || arena.distance(me, enemy) <= CLOAK_SPOTTING_RANGE + enemy.r);
  const body = world.centralBody;
  return {
    time: thousandth(world.time),
    me: ship(me),
    enemy: seen ? ship(enemy) : null,
    body: { kind: world.theme.centralBody.kind, ...place(body), r: hundredth(body.r), gm: hundredth(world.GM) },
    wells: world.wells.filter((w) => w.alive).map((w) => ({ mine: mine(w.owner), ...moving(w), r: w.r, gm: w.GM, reach: w.radius, left: thousandth(w.t) })),
    rocks: world.solidAsteroids().map((a) => ({ ...moving(a), r: hundredth(a.r), hp: a.hp })),
    shots: world.projectiles.filter((p) => p.alive).map((p) => ({
      id: p.id, mine: mine(p.owner), ...moving(p), r: p.r, damage: p.damage,
      left: p.lifetime > 0 ? thousandth(p.lifetime - p.age) : null, // (0: it lasts until something destroys it)
      gravity: p.gravity, homing: !!p.homing, shootable: p.shootable,
    })),
    drones: world.drones.filter((d) => d.alive).map((d) => ({
      id: d.id, mine: mine(d.owner), type: d.type, ...moving(d), r: d.r, crew: d.crew, left: thousandth(d.life), returning: d.returning,
      on: d.attached ? (d.attached === me ? 'me' : 'enemy') : null,
    })),
    zones: world.zones.filter((z) => z.alive).map((z) => ({ mine: mine(z.owner), look: z.look, ...moving(z), r: hundredth(z.radius), left: thousandth(z.t) })),
    walls: world.walls.filter((w) => w.alive).map((w) => ({ mine: mine(w.owner), ...place(w), dx: hundredth(w.dx), dy: hundredth(w.dy), left: thousandth(w.t) })),
    hazards: world.hazards.filter((h) => h.alive).map((h) => ({ type: h.type, phase: h.phase, left: thousandth(h.t), angle: thousandth(h.angle), front: hundredth(h.front) })),
    powerUps: world.powerUps.filter((p) => p.alive && p.presence === undefined).map((p) => ({ name: p.what.name, ...moving(p), r: p.r, left: thousandth(p.t) })),
  };
}

export type PilotView = ReturnType<typeof pilotView>;
export type MatchInfo = ReturnType<typeof matchInfo>;

/** What a pilot answers: how far to turn (counter-clockwise if above 0), and which keys to hold until it decides again. */
export interface PilotOrders { turn: Radians; thrust: boolean; primary: boolean; secondary: boolean }
