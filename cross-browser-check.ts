// One-off: gauntlet runs flown in each browser engine, played again in Node.
import { chromium, firefox, webkit } from '@playwright/test';
import { createServer } from 'vite';
import { readFile } from 'node:fs/promises';
import { loadConfig } from './src/config.ts';
import { playRun } from './src/gauntlet-replay.ts';
const config = await loadConfig(async (f) => JSON.parse(await readFile(f, 'utf8')));
const server = await createServer({ server: { port: 8123 } }); await server.listen();
let bad = 0;
for (const type of [chromium, firefox, webkit]) {
  const browser = await type.launch(), page = await browser.newPage();
  await page.goto('http://localhost:8123/README.md');
  const runs = await page.evaluate(async () => {
    const at = (f: string) => import(/* @vite-ignore */ `${location.origin}/src/${f}.ts`);
    const [{ loadConfig, browserReadJson }, { GauntletRun }, { World }, { AIPilot }, { KeyLog }, { packInput, unpackInput }, { TeamMatch }, { makeRng }] = await Promise.all(['config', 'gauntlet', 'sim', 'ai', 'run-keys', 'net', 'teams', 'util'].map(at));
    const config = await loadConfig((p: string) => browserReadJson('/' + p)), out = [];
    for (let n = 0; n < 72; n++) {
      const run = new GauntletRun(config.ships[n % config.ships.length], config.ships, config.gauntlet, 1000 + n), log = new KeyLog();
      while (!run.over) {
        const { ships, seed, crew, skills, hazards } = run.start;
        const world = new World(config.game, ships, { crew, hazardLevel: hazards, seed });
        const foe = new AIPilot(world, world.ships[1], skills[1]);
        const me = new AIPilot(Object.create(world, { rng: { value: makeRng(n) } }), world.ships[0], 'hard');
        while (!world.over) { const k = packInput(me.update()); log.add(k); world.step([unpackInput(k), foe.update()]); world.drainEvents(); }
        run.record(TeamMatch.resultOf(world).crew[0]);
        if (!run.over) run.take(n % run.offers.length);
      }
      out.push({ release: 'a'.repeat(40), ship: run.base.id, seed: run.seed, picks: run.picks, keys: log.text(), points: run.points, won: run.won, steps: log.steps });
    }
    return out;
  });
  let same = 0, steps = 0, won = 0;
  for (const r of runs) { steps += r.steps; won += r.won; try { if (playRun(config, r).points === r.points) same++; } catch (e) { console.log(r.ship, r.seed, (e as Error).message); } }
  if (same !== runs.length) bad++;
  console.log(`RESULT ${type.name()} ${browser.version()}: ${same} of ${runs.length} the same, ${won} fights won, ${steps} steps, longest keys ${Math.max(...runs.map((r) => r.keys.length))}`);
  await browser.close();
}
await server.close();
process.exit(bad);
