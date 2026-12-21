#!/usr/bin/env node
// Headless AI-vs-AI tournament for balancing. Runs the real simulation with no
// graphics and prints how often each ship beats each other ship.
//
//   node tools/simulate.ts            # 20 matches per pairing
//   node tools/simulate.ts 100        # 100 matches per pairing
//   node tools/simulate.ts talon_interceptor bastion_carrier
//   node tools/simulate.ts 50 talon_interceptor bastion_carrier

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import type { ReadJson, ShipConfig } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson: ReadJson = async (p) => JSON.parse(await readFile(path.join(root, p), 'utf8'));

const args = process.argv.slice(2);
// The number of matches comes first and may be left out; everything else is a ship.
const N = /^\d+$/.test(args[0] ?? '') ? Number(args.shift()) || 20 : 20;
const only = args;
const MAX_SECONDS = 180;

const { game, ships } = await loadConfig(readJson);
const unknown = only.filter((id) => !ships.some((s) => s.id === id));
if (unknown.length) {
  console.error(`No such ship: ${unknown.join(', ')}\nShips: ${ships.map((s) => s.id).join(', ')}`);
  process.exit(1);
}
const roster = only.length ? ships.filter((s) => only.includes(s.id)) : ships;

export function runMatch(a: ShipConfig, b: ShipConfig, seed: number) {
  // Alternate sides so start position doesn't bias results.
  const world = new World(game, [a, b], { seed });
  const pilots = world.ships.map((s) => new AIPilot(world, s));
  const maxSteps = Math.round(MAX_SECONDS / world.dt);
  for (let i = 0; i < maxSteps && !world.over; i++) {
    world.step(pilots.map((p) => p.update()));
    world.events.length = 0;
  }
  return { winner: world.over ? world.winner ?? -1 : -1, time: world.time, crew: world.ships.map((s) => s.crew) };
}

const wins: Record<string, number> = {};
const rows: string[] = [];
for (let i = 0; i < roster.length; i++) {
  for (let j = i + 1; j < roster.length; j++) {
    const a = roster[i], b = roster[j];
    let aw = 0, bw = 0, draws = 0, totalTime = 0;
    for (let k = 0; k < N; k++) {
      const swap = k % 2 === 1;
      const r = runMatch(swap ? b : a, swap ? a : b, 1000 + k);
      totalTime += r.time;
      const winnerId = r.winner < 0 ? null : (r.winner === 0) !== swap ? a.id : b.id;
      if (winnerId === a.id) aw++;
      else if (winnerId === b.id) bw++;
      else draws++;
    }
    wins[a.id] = (wins[a.id] ?? 0) + aw;
    wins[b.id] = (wins[b.id] ?? 0) + bw;
    rows.push(`${a.id.padEnd(12)} vs ${b.id.padEnd(12)}  ${String(aw).padStart(4)} - ${String(bw).padEnd(4)} draws ${draws}  avg ${(totalTime / N).toFixed(1)}s`);
  }
}

console.log(`${N} matches per pairing (AI vs AI, sides alternate)\n`);
console.log(rows.join('\n'));
console.log('\nTotal wins (score in brackets):');
for (const s of roster) console.log(`  ${s.id.padEnd(12)} ${String(wins[s.id] ?? 0).padStart(5)}   [score ${s.score}]`);
