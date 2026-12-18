#!/usr/bin/env node
// Converts the ship roster (one ships.json, roster schema v1) into the game's
// per-ship config files: config/ships/<id>.json plus config/ships/index.json.
//
//   node tools/import-roster.ts path/to/ships.json
//
// Visual choices (hull model, colors, projectile looks) aren't in the roster,
// so they live in STYLE below. Hand edits to config/ships/*.json are
// overwritten by a re-import, except each file's "model" block, which is kept.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Color, Json } from '../src/types.ts';

/** An ability or ship as the roster file writes it: loose JSON, checked by the game's schema after import. */
type RosterEntry = Json;
/** The game's JSON for an ability, built up field by field. */
type Out = Record<string, unknown>;
interface Style { type: string; color: Color; accent: Color; engine: Color; weapon: [Color, Color] }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src) { console.error('usage: node tools/import-roster.ts ships.json'); process.exit(1); }

const STYLE: Record<string, Style> = {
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
  variable_kestrel: { type: 'valkyrie', color: '#e8e8ee', accent: '#2a5ad8', engine: '#7fc0ff', weapon: ['#ffd070', '#7fc0ff'] },
  ragnarok_ark: { type: 'asgard', color: '#9aa0a8', accent: '#6fd0ff', engine: '#9fe8ff', weapon: ['#8fe0ff', '#ffb050'] },
  golden_improbability: { type: 'improbable', color: '#f4f2ea', accent: '#d8b040', engine: '#ffe08a', weapon: ['#ff7ad8', '#ffe08a'] },
  hex_bloom: { type: 'thargoid', color: '#3a4a3c', accent: '#6dff9a', engine: '#6dff9a', weapon: ['#a8ff3a', '#6dffd8'] },
  polite_disagreement: { type: 'culture', color: '#d8d0c0', accent: '#5a8ab8', engine: '#ffc890', weapon: ['#e0f0ff', '#b890ff'] },
  psion_arbiter: { type: 'protoss', color: '#c8a050', accent: '#3a78ff', engine: '#7fb8ff', weapon: ['#7fd8ff', '#5a8aff'] },
  ravager_hulk: { type: 'reaver', color: '#5a4c40', accent: '#9a2a1a', engine: '#ff5a20', weapon: ['#ff7a20', '#ffb060'] },
  red_marlin: { type: 'marlin', color: '#c8302a', accent: '#e8e0d0', engine: '#ffb060', weapon: ['#ff9a40', '#d8e0e8'] },
  teardrop_probe: { type: 'droplet', color: '#e8eef4', accent: '#bcd0e0', engine: '#ffffff', weapon: ['#e8f4ff', '#ffffff'] },
  formic_breaker: { type: 'monitor', color: '#7a8088', accent: '#3a5a3a', engine: '#ffcf70', weapon: ['#bfe8ff', '#ff6040'] },
  nova_ascendant: { type: 'andromeda', color: '#b8bcc4', accent: '#3a4a8a', engine: '#9fb8ff', weapon: ['#ff6060', '#ffe0a0'] },
  grid_lightjet: { type: 'lightjet', color: '#14181e', accent: '#20e8ff', engine: '#20e8ff', weapon: ['#20e8ff', '#20e8ff'] },
};

// Optional fields copied over as they are when an ability has them.
const PASS: Record<string, string[]> = {
  projectile: ['explode', 'fuse', 'spawnAt', 'range', 'spawnOffset', 'zone', 'corrode', 'status', 'pierces', 'orbit', 'returns', 'bounces', 'holdCharge'],
  beam: ['status', 'chain', 'autoAim', 'look'],
  channel: ['trail', 'look'],
  blink: ['pathDamage'],
  area: ['status', 'subvert'],
};
const pass = (a: RosterEntry, out: Out): Out => { for (const k of PASS[a.type] ?? []) if (a[k] !== undefined) out[k] = a[k]; return out; };

function ability(a: RosterEntry, color: Color): Out {
  const base: Out = { name: a.name, type: a.type, energyCost: a.energyCost, color };
  if (a.cooldown) base.cooldown = a.cooldown;
  switch (a.type) {
    case 'projectile': {
      const gravity = !!a.affectedByGravity;
      const mine = a.triggerRadius > 0;
      const out: Out = {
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
      return pass(a, out);
    }
    case 'beam': {
      const out: Out = { ...base, range: a.range, damage: a.damage, width: Math.round((2 + a.damage * 0.7) * 10) / 10, duration: 0.12 };
      if (a.chargeTime) out.chargeTime = a.chargeTime;
      if (a.pierces) out.pierces = true;
      if (a.sweepArcDeg) { out.sweepArc = a.sweepArcDeg; out.sweepTime = a.sweepTime ?? 0.5; }
      if (a.crewStolen) out.crewStolen = a.crewStolen;
      if (a.energyDrain) out.energyDrain = a.energyDrain;
      if (a.scalesWithEnergy) out.scalesWithEnergy = true;
      if (a.width) out.width = a.width;
      return pass(a, out);
    }
    case 'channel': {
      const out: Out = { ...base, drainPerSecond: a.drainPerSecond, range: a.range, pullForce: a.pullForce };
      for (const k of ['drag', 'damagePerSecond', 'width']) if (a[k] !== undefined) out[k] = a[k];
      return pass(a, out);
    }
    case 'shield':
      return { ...base, duration: a.duration };
    case 'rewind':
      return { ...base, seconds: a.seconds, invulnerableTime: a.invulnerableTime ?? 0 };
    case 'summon': {
      const crewed = a.crewFromShip ? { crewFromShip: true } : {};
      if (a.drone === 'boarder') return { ...base, drone: 'boarder', count: a.count, maxActive: a.maxActive, droneCrew: a.droneCrew, crewPerSecond: a.crewPerSecond, boardTime: a.boardTime, droneLifetime: a.droneLifetime, speed: a.speed, turnRate: a.homingTurnRate, droneRadius: 8, ...crewed };
      if (a.drone === 'decoy') return { ...base, drone: 'decoy', count: a.count ?? 1, maxActive: a.maxActive, droneCrew: a.droneCrew, droneLifetime: a.droneLifetime, speed: a.speed };
      if (a.drone === 'swarmer') return { ...base, drone: 'swarmer', count: a.count, maxActive: a.maxActive, droneCrew: a.droneCrew, damage: a.droneDamage, droneLifetime: a.droneLifetime, speed: a.speed, turnRate: a.homingTurnRate, droneRadius: 6, ...crewed };
      return a.drainPerSecond
        ? { ...base, drone: 'leech', count: 1, maxActive: a.maxActive ?? 2, droneCrew: a.droneCrew, speed: a.speed, turnRate: a.homingTurnRate, drainPerSecond: a.drainPerSecond, drainTime: a.drainTime, droneLifetime: (a.drainTime ?? 6) + 10, ...crewed }
        : { ...base, drone: 'fighter', count: a.count, maxActive: a.maxActive, droneCrew: a.droneCrew, damage: a.droneDamage, droneLifetime: a.droneLifetime, speed: 260, turnRate: 200, ...crewed };
    }
    case 'buff': {
      const out: Out = { ...base, duration: a.duration };
      for (const k of ['thrustMultiplier', 'maxSpeedMultiplier', 'turnMultiplier', 'zeroVelocity', 'ignoreGravity', 'ramDamage', 'evadeChance']) if (a[k] !== undefined) out[k] = a[k];
      return out;
    }
    case 'area':
      return pass(a, { ...base, radius: a.radius, push: a.push, destroysEnergyProjectiles: !!a.destroysEnergyProjectiles });
    case 'transform':
      return { ...base, modes: a.modes, thrustMultiplier: a.thrustMultiplier ?? 1, maxSpeedMultiplier: a.maxSpeedMultiplier ?? 1, turnMultiplier: a.turnMultiplier ?? 1, damageMultiplier: a.damageMultiplier ?? 1 };
    case 'improbability':
      return { ...base, effects: a.effects };
    case 'toggle': // the roster's only toggle is a cloak
      return { ...base, type: 'cloak', duration: a.duration, firstShotMultiplier: a.firstShotMultiplier ?? 1 };
    case 'maneuver':
      return { ...base, rotate: a.rotateDeg, velocity: a.velocity ?? (a.keepMomentum === false ? 'stop' : 'keep') };
    case 'teleport': {
      const out: Out = { ...base, spoolTime: a.spoolTime, minDistanceFromEnemy: a.minDistanceFromEnemy };
      if (a.destination === 'behindEnemy') { out.destination = 'behindEnemy'; out.behindDistance = a.behindDistance ?? 220; }
      return out;
    }
    case 'blink':
      return pass(a, { ...base, distance: a.distance, invulnerableTime: a.invulnerableTime ?? 0 });
    default:
      throw new Error(`Don't know how to import ability type "${a.type}" (${a.id})`);
  }
}

const roster = JSON.parse(await readFile(src, 'utf8'));
const dir = path.join(root, 'config/ships');
await mkdir(dir, { recursive: true });
const ids: string[] = [];
for (const s of roster.ships) {
  const style: Style = STYLE[s.id] ?? { type: 'fighter', color: '#cccccc', accent: '#ff5533', engine: '#ff9944', weapon: ['#ffffff', '#ffffff'] };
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
    ai: { preferredRange: s.aiPreferredRange ?? Math.round(Math.min(450, Math.max(160, (s.abilities[0].range ?? (s.abilities[0].speed ?? 400) * (s.abilities[0].lifetime ?? 1)) * 0.6))) },
  };
  await writeFile(file, JSON.stringify(out, null, 2) + '\n');
  ids.push(s.id);
}
// Cheapest first so the picker reads like a price list.
const byScore = (roster.ships as RosterEntry[]).slice().sort((a, b) => a.score - b.score).map((s) => s.id);
await writeFile(path.join(dir, 'index.json'), JSON.stringify({
  _doc: 'Ships listed here appear in the ship picker. Add a file to config/ships/ and its id here to add a ship.',
  ships: byScore,
}, null, 2) + '\n');
console.log(`Imported ${ids.length} ships into config/ships/`);
