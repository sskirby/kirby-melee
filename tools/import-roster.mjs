#!/usr/bin/env node
// Converts the ship roster (one ships.json, roster schema v1) into the game's
// per-ship config files: config/ships/<id>.json plus config/ships/index.json.
//
//   node tools/import-roster.mjs path/to/ships.json
//
// Visual choices (hull model, colors, projectile looks) aren't in the roster,
// so they live in STYLE below. Hand edits to config/ships/*.json are
// overwritten by a re-import, except each file's "model" block, which is kept.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src) { console.error('usage: node tools/import-roster.mjs ships.json'); process.exit(1); }

const STYLE = {
  dominion_wedge: { type: 'cruiser', color: '#b8bec6', accent: '#5c6b7a', engine: '#7fb8ff', weapon: ['#7fff7f', '#9fe0ff'] },
  bastion_carrier: { type: 'carrier', color: '#8d939b', accent: '#c96f2d', engine: '#ffb060', weapon: ['#ffd27a', '#ffb060'] },
  veiled_crescent: { type: 'crescent', color: '#3b5d7a', accent: '#9ff0ff', engine: '#7ff0ff', weapon: ['#9ff0ff', '#c0a0ff'] },
  shard_lattice: { type: 'crystal', color: '#7fe0c0', accent: '#e0fff4', engine: '#a0ffe0', weapon: ['#a0ffe0', '#c8ff5a'] },
  umbral_weaver: { type: 'alien', color: '#5a4470', accent: '#b04cff', engine: '#d38cff', weapon: ['#d38cff', '#d38cff'] },
  concord_explorer: { type: 'saucer', color: '#d8dde6', accent: '#5b7fb8', engine: '#6fb7ff', weapon: ['#ffa040', '#7fc8ff'] },
  mire_leech: { type: 'organic', color: '#4f6b2e', accent: '#b6e04a', engine: '#c8ff5a', weapon: ['#b6e04a', '#c8ff5a'] },
  kharr_raptor: { type: 'raptor', color: '#5e7254', accent: '#8b2c2c', engine: '#66ff88', weapon: ['#66ff88', '#88ffcc'] },
  starwing_brawler: { type: 'fighter', color: '#e6e6e6', accent: '#d0302a', engine: '#ff8a3c', weapon: ['#ff5040', '#ffffff'] },
  talon_interceptor: { type: 'dart', color: '#c7ccd6', accent: '#2f6fd0', engine: '#7fb8ff', weapon: ['#ff4040', '#7fd0ff'] },
  chrome_raider: { type: 'raider', color: '#c9ced6', accent: '#ff2a2a', engine: '#ff4040', weapon: ['#ffd27a', '#ff4040'] },
  iron_swarm: { type: 'swarm', color: '#8a8f99', accent: '#ffcf3a', engine: '#ffd27a', weapon: ['#ffe066', '#ffcf3a'] },
  basilica_dreadnought: { type: 'cathedral', color: '#8a8272', accent: '#c9a441', engine: '#ffb347', weapon: ['#ffcf6a', '#ffe0a0'] },
  scrap_krusha: { type: 'scrapper', color: '#6f6a5c', accent: '#c0302a', engine: '#ff7a2a', weapon: ['#ffd23a', '#ff6a3a'] },
  wraithsong_corsair: { type: 'wraith', color: '#e8e4f0', accent: '#3fb0c8', engine: '#9ffcff', weapon: ['#7ff8ff', '#c8a0ff'] },
  tomb_scythe: { type: 'scythe', color: '#3d4144', accent: '#3cff6e', engine: '#3cff6e', weapon: ['#5cff7a', '#3cff9e'] },
  hive_kraken: { type: 'kraken', color: '#5b3a6e', accent: '#d8c8a0', engine: '#c86bff', weapon: ['#b8ff4a', '#ff6bd0'] },
  zealot_lantern: { type: 'covenant', color: '#6a4c9c', accent: '#c8b8ff', engine: '#7fa8ff', weapon: ['#ff7af0', '#a0c8ff'] },
  torch_corvette: { type: 'corvette', color: '#7c8288', accent: '#d4a020', engine: '#bfe0ff', weapon: ['#ffd070', '#9fdcff'] },
  fold_navigator: { type: 'heighliner', color: '#a8865a', accent: '#3a6ec8', engine: '#ffa850', weapon: ['#ff5a3a', '#7aa8ff'] },
  singularity_frigate: { type: 'frigate', color: '#dfe3e8', accent: '#2a4ea8', engine: '#5fa8ff', weapon: ['#9fd8ff', '#8a5cff'] },
  stasis_warden: { type: 'warden', color: '#b59a5e', accent: '#5a4a2e', engine: '#ffcf70', weapon: ['#ffb060', '#6ad8ff'] },
  paradox_box: { type: 'paradox', color: '#1f3e8a', accent: '#e8f0ff', engine: '#9fd0ff', weapon: ['#ffe07a', '#7fd8ff'] },
  dawnstar_battleship: { type: 'battleship', color: '#8c9096', accent: '#a83228', engine: '#ff8a3c', weapon: ['#7fe0ff', '#bfe8ff'] },
};

function ability(a, color) {
  const base = { name: a.name, type: a.type, energyCost: a.energyCost, color };
  if (a.cooldown) base.cooldown = a.cooldown;
  switch (a.type) {
    case 'projectile': {
      const gravity = !!a.affectedByGravity;
      const mine = a.triggerRadius > 0;
      const out = {
        ...base,
        speed: a.speed ?? 0,
        inheritVelocity: true,
        damage: a.damage,
        lifetime: a.lifetime,
        radius: a.radius ?? (mine ? 7 : Math.round((2 + a.damage * 0.6) * 10) / 10),
        mass: a.mass ?? (gravity ? Math.round(a.damage * 0.4 * 10) / 10 : 0),
        gravity,
        look: a.look ?? (mine ? 'mine' : a.burstOnRelease ? 'crystal' : a.homingTurnRate ? 'missile' : gravity ? 'slug' : 'bolt'),
      };
      if (a.sidesDeg) out.sides = a.sidesDeg;
      if (a.spacing) out.spacing = a.spacing;
      if (a.jitterDeg) out.jitter = a.jitterDeg;
      if (a.recoil) out.recoil = a.recoil;
      if (a.tether) out.tether = a.tether;
      if (a.well) out.well = a.well;
      if (a.count) out.count = a.count;
      if (a.spreadDeg) out.spread = a.spreadDeg;
      if (a.homingTurnRate) out.homing = { turnRate: a.homingTurnRate, acceleration: 150, maxSpeed: Math.round(a.speed * 1.4) };
      if (a.shootable) out.shootable = true;
      if (a.destroysProjectiles) out.destroysProjectiles = true;
      if (a.triggerRadius) out.triggerRadius = a.triggerRadius;
      if (a.maxActive) out.maxActive = a.maxActive;
      if (a.burstOnRelease) { out.burstOnRelease = true; out.burst = { count: a.shardCount ?? 8, damage: a.shardDamage ?? 1, speed: 320, lifetime: 0.5 }; }
      return out;
    }
    case 'beam': {
      const out = { ...base, range: a.range, damage: a.damage, width: Math.round((2 + a.damage * 0.7) * 10) / 10, duration: 0.12 };
      if (a.chargeTime) out.chargeTime = a.chargeTime;
      if (a.pierces) out.pierces = true;
      if (a.sweepArcDeg) { out.sweepArc = a.sweepArcDeg; out.sweepTime = a.sweepTime ?? 0.5; }
      if (a.crewStolen) out.crewStolen = a.crewStolen;
      if (a.energyDrain) out.energyDrain = a.energyDrain;
      if (a.scalesWithEnergy) out.scalesWithEnergy = true;
      if (a.width) out.width = a.width;
      return out;
    }
    case 'channel': {
      const out = { ...base, drainPerSecond: a.drainPerSecond, range: a.range, pullForce: a.pullForce };
      for (const k of ['drag', 'damagePerSecond', 'width']) if (a[k] !== undefined) out[k] = a[k];
      return out;
    }
    case 'shield':
      return { ...base, duration: a.duration };
    case 'rewind':
      return { ...base, seconds: a.seconds, invulnerableTime: a.invulnerableTime ?? 0 };
    case 'summon': {
      const crewed = a.crewFromShip ? { crewFromShip: true } : {};
      if (a.drone === 'swarmer') return { ...base, drone: 'swarmer', count: a.count, maxActive: a.maxActive, droneCrew: a.droneCrew, damage: a.droneDamage, droneLifetime: a.droneLifetime, speed: a.speed, turnRate: a.homingTurnRate, droneRadius: 6, ...crewed };
      return a.drainPerSecond
        ? { ...base, drone: 'leech', count: 1, maxActive: a.maxActive ?? 2, droneCrew: a.droneCrew, speed: a.speed, turnRate: a.homingTurnRate, drainPerSecond: a.drainPerSecond, drainTime: a.drainTime, droneLifetime: (a.drainTime ?? 6) + 10, ...crewed }
        : { ...base, drone: 'fighter', count: a.count, maxActive: a.maxActive, droneCrew: a.droneCrew, damage: a.droneDamage, droneLifetime: a.droneLifetime, speed: 260, turnRate: 200, ...crewed };
    }
    case 'buff': {
      const out = { ...base, duration: a.duration };
      for (const k of ['thrustMultiplier', 'maxSpeedMultiplier', 'zeroVelocity', 'ignoreGravity', 'ramDamage', 'evadeChance']) if (a[k] !== undefined) out[k] = a[k];
      return out;
    }
    case 'area':
      return { ...base, radius: a.radius, push: a.push, destroysEnergyProjectiles: !!a.destroysEnergyProjectiles };
    case 'toggle': // the roster's only toggle is a cloak
      return { ...base, type: 'cloak', duration: a.duration, firstShotMultiplier: a.firstShotMultiplier ?? 1 };
    case 'maneuver':
      return { ...base, rotate: a.rotateDeg, velocity: a.velocity ?? (a.keepMomentum === false ? 'stop' : 'keep') };
    case 'teleport': {
      const out = { ...base, spoolTime: a.spoolTime, minDistanceFromEnemy: a.minDistanceFromEnemy };
      if (a.destination === 'behindEnemy') { out.destination = 'behindEnemy'; out.behindDistance = a.behindDistance ?? 220; }
      return out;
    }
    case 'blink':
      return { ...base, distance: a.distance, invulnerableTime: a.invulnerableTime ?? 0 };
    default:
      throw new Error(`Don't know how to import ability type "${a.type}" (${a.id})`);
  }
}

const roster = JSON.parse(await readFile(src, 'utf8'));
const dir = path.join(root, 'config/ships');
await mkdir(dir, { recursive: true });
const ids = [];
for (const s of roster.ships) {
  const style = STYLE[s.id] ?? { type: 'fighter', color: '#cccccc', accent: '#ff5533', engine: '#ff9944', weapon: ['#ffffff', '#ffffff'] };
  const file = path.join(dir, `${s.id}.json`);
  let model = { type: style.type, color: style.color, accent: style.accent, engine: style.engine, scale: 1 };
  if (existsSync(file)) model = JSON.parse(await readFile(file, 'utf8')).model ?? model;
  const out = {
    id: s.id,
    name: s.name,
    inspiration: s.inspiredBy,
    role: s.role,
    description: s.description,
    score: s.score,
    crew: s.crew,
    crewMax: s.crewMax ?? s.crew,
    energy: { max: s.energyMax, regenPerSecond: s.energyRegen },
    mass: s.mass,
    radius: s.radius,
    thrust: s.thrust,
    maxSpeed: s.maxSpeed,
    turnRate: s.turnRate,
    model,
    primary: ability(s.abilities[0], style.weapon[0]),
    secondary: ability(s.abilities[1], style.weapon[1]),
    ai: { preferredRange: Math.round(Math.min(450, Math.max(160, (s.abilities[0].range ?? (s.abilities[0].speed ?? 400) * (s.abilities[0].lifetime ?? 1)) * 0.6))) },
  };
  await writeFile(file, JSON.stringify(out, null, 2) + '\n');
  ids.push(s.id);
}
// Cheapest first so the picker reads like a price list.
const byScore = roster.ships.slice().sort((a, b) => a.score - b.score).map((s) => s.id);
await writeFile(path.join(dir, 'index.json'), JSON.stringify({
  _doc: 'Ships listed here appear in the ship picker. Add a file to config/ships/ and its id here to add a ship.',
  ships: byScore,
}, null, 2) + '\n');
console.log(`Imported ${ids.length} ships into config/ships/`);
