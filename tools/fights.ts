// Headless computer-vs-computer fights and what they add up to, for the balance
// tool (tools/simulate.ts). Flying many at once: tools/fight-worker.ts.

import { readFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import type { CentralBodyKind, GameConfig, ShipConfig } from '../src/types.ts';

/** The game's config and ships, as this checkout has them. */
export const loadRoster = () => loadConfig(async (path) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8')));

/** A fight nobody has won by now is a draw. */
const MAX_SECONDS = 180;
/** Seeds kept apart for each pairing: more fights than this in one pairing would share seeds with the next one. */
const SEEDS_PER_PAIRING = 100_000;

/** What killed a ship: flying into the central body or an asteroid, or anything the other ship did. */
export type Killer = 'centralBody' | 'asteroid' | 'enemy';

/** One ship's side of a fight. */
export interface Side {
  ship: string;
  won: boolean;
  /** What killed it, or null if it lived. */
  killer: Killer | null;
  /** It used its special at least once. */
  usedSpecial: boolean;
}

export interface Fight {
  sides: [Side, Side];
  body: CentralBodyKind;
  seconds: number;
}

/**
 * The seed of a pairing's `k`th fight. Each pairing has seeds of its own, so that a ship's
 * fights are not the same few central bodies and asteroid fields over and over, and they
 * stay the same whatever else is played, so that runs before and after a change compare.
 */
export function fightSeed(base: number, i: number, j: number, rosterSize: number, k: number): number {
  return base + (i * rosterSize + j) * SEEDS_PER_PAIRING + k;
}

/** Fly one fight to its end. */
export function fly(game: GameConfig, a: ShipConfig, b: ShipConfig, seed: number): Fight {
  const world = new World(game, [a, b], { seed });
  const pilots = world.ships.map((s) => new AIPilot(world, s));
  const usedSpecial = [false, false];
  const steps = Math.round(MAX_SECONDS / world.dt);
  for (let i = 0; i < steps && !world.over; i++) {
    world.step(pilots.map((p) => p.update()));
    for (const e of world.events) {
      if (e.type === 'ability' && e.slot === 'secondary') usedSpecial[world.ships.findIndex((s) => s.id === e.id)] = true;
    }
    // Held abilities report no event: they show as the ship's channel while they run.
    world.ships.forEach((s, n) => { if (s.channel && s.channel === s.cfg.secondary) usedSpecial[n] = true; });
    world.events.length = 0;
  }
  const side = (n: number): Side => {
    const s = world.ships[n];
    return { ship: s.cfg.id, won: world.over && world.winner === n, killer: s.alive ? null : s.crashedInto?.what ?? 'enemy', usedSpecial: usedSpecial[n] };
  };
  return { sides: [side(0), side(1)], body: world.theme.centralBody.kind, seconds: world.time };
}

/** What one ship's fights add up to. Every share is of the fights it played, from 0 to 1. */
export interface ShipRecord {
  ship: string;
  fights: number;
  winRate: number;
  /** One standard error of the win rate: another run lands within this of it about two times in three. */
  error: number;
  draws: number;
  killedBy: { [K in Killer]: number };
  /** Win rate round each kind of central body; null if it never fought there. */
  winRateAt: { [K in CentralBodyKind]: number | null };
  specialUnused: number;
  /** Mean length of a fight. */
  seconds: number;
}

/** Add up the fights `ship` was in. */
export function recordOf(ship: string, all: readonly Fight[]): ShipRecord {
  const mine = all.flatMap((f) => {
    const n = f.sides.findIndex((s) => s.ship === ship);
    return n < 0 ? [] : [{ fight: f, me: f.sides[n], foe: f.sides[1 - n] }];
  });
  const share = (test: (m: (typeof mine)[number]) => boolean, of = mine) => of.filter(test).length / Math.max(1, of.length);
  const winRateAt = (body: CentralBodyKind) => {
    const there = mine.filter((m) => m.fight.body === body);
    return there.length ? share((m) => m.me.won, there) : null;
  };
  const byFoe = Map.groupBy(mine, (m) => m.foe.ship);
  return {
    ship, fights: mine.length,
    winRate: share((m) => m.me.won),
    error: standardError([...byFoe.values()].map((fights) => ({ wins: fights.filter((m) => m.me.won).length, fights: fights.length }))),
    draws: share((m) => !m.me.won && !m.foe.won),
    killedBy: { centralBody: share((m) => m.me.killer === 'centralBody'), asteroid: share((m) => m.me.killer === 'asteroid'), enemy: share((m) => m.me.killer === 'enemy') },
    winRateAt: { planet: winRateAt('planet'), star: winRateAt('star'), blackHole: winRateAt('blackHole') },
    specialUnused: share((m) => !m.me.usedSpecial),
    seconds: mine.reduce((t, m) => t + m.fight.seconds, 0) / Math.max(1, mine.length),
  };
}

/**
 * The standard error of a win rate over several opponents. Which opponents are easy is not
 * chance, so only the luck within each pairing counts, unless a pairing has a single fight
 * and says nothing about its luck.
 */
export function standardError(pairings: readonly { wins: number; fights: number }[]): number {
  const total = pairings.reduce((n, p) => n + p.fights, 0);
  if (!total) return 0;
  if (pairings.some((p) => p.fights < 2)) {
    const rate = pairings.reduce((n, p) => n + p.wins, 0) / total;
    return Math.sqrt((rate * (1 - rate)) / total);
  }
  // Each pairing's fights * its variance, estimated from its own fights (hence the - 1).
  const variance = pairings.reduce((v, { wins, fights }) => v + (fights * wins * (fights - wins)) / (fights * (fights - 1)), 0);
  return Math.sqrt(variance) / total;
}

/** score = base + perWin * win rate */
export interface ScoreLine { base: number; perWin: number }

/** The straight line that fits these ships' scores best (least squares), or null if they all win equally often. */
export function fitScores(ships: readonly { score: number; winRate: number }[]): ScoreLine | null {
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const rate = mean(ships.map((s) => s.winRate)), score = mean(ships.map((s) => s.score));
  const spread = ships.reduce((n, s) => n + (s.winRate - rate) ** 2, 0);
  if (!(spread > 0)) return null;
  const perWin = ships.reduce((n, s) => n + (s.winRate - rate) * (s.score - score), 0) / spread;
  return { base: score - perWin * rate, perWin };
}

export const scoreAt = (line: ScoreLine, winRate: number): number => line.base + line.perWin * winRate;
