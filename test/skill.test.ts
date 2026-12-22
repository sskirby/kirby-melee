// The computer pilot's skill levels (src/skill.ts, src/ai.ts). That normal changes no fight: test/replays.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { World } from '../src/sim.ts';
import { hashWorld } from '../src/netstate.ts';
import { DEFAULT_SKILL_LEVELS, skillLevel, type Skill } from '../src/skill.ts';
import { byId, config, still } from './arena.ts';
import { radians } from '../src/angles.ts';
import type { GameConfig, SkillLevel } from '../src/types.ts';

/** `still` with one level changed. */
const rules = (easy: SkillLevel): GameConfig => ({ ...still, ai: { ...still.ai, skillLevels: { easy } } });

/** A fight to the end (or `seconds`) between two computer players. */
function fight(game: GameConfig, ids: [string, string], skills: [Skill?, Skill?], seed: number, seconds = 120): World {
  const w = new World(game, ids.map(byId), { seed });
  const pilots = w.ships.map((s, i) => new AIPilot(w, s, skills[i]));
  for (let i = 0; i < seconds / w.dt && !w.over; i++) w.step(pilots.map((p) => p.update()));
  return w;
}

test('normal is the config as written, whatever the levels say, and so is a level that changes nothing', () => {
  const plain = hashWorld(fight(still, ['talon_interceptor', 'hive_kraken'], [], 4, 15));
  const same = { reactionTimeMultiplier: 1, aimErrorMultiplier: 1, energyShare: 1 };
  assert.equal(hashWorld(fight(rules({ energyShare: 0 }), ['talon_interceptor', 'hive_kraken'], ['normal', 'normal'], 4, 15)), plain);
  assert.equal(hashWorld(fight(rules(same), ['talon_interceptor', 'hive_kraken'], ['easy', 'easy'], 4, 15)), plain);
  assert.notEqual(hashWorld(fight(still, ['talon_interceptor', 'hive_kraken'], ['easy', 'normal'], 4, 15)), plain);
});

test('what the config leaves out of a level is as shipped', () => {
  assert.deepEqual(config.ai.skillLevels, DEFAULT_SKILL_LEVELS);
  assert.deepEqual(skillLevel(rules({ energyShare: 0.9 }), 'easy'), { ...DEFAULT_SKILL_LEVELS.easy, energyShare: 0.9 });
  assert.deepEqual(skillLevel({ ...still, ai: { ...still.ai, skillLevels: undefined } }, 'hard'), DEFAULT_SKILL_LEVELS.hard);
});

test('a level scales how often the pilot thinks and how far its aim wanders', () => {
  const pilot = (skill: Skill) => { const w = new World(still, [byId('red_marlin'), byId('red_marlin')], { seed: 1 }); const p = new AIPilot(w, w.ships[0], skill); p.update(); return p; };
  const [easy, normal, hard] = (['easy', 'normal', 'hard'] as const).map(pilot);
  assert.equal(easy.thinkTimer, normal.thinkTimer * 1.5);
  assert.equal(hard.thinkTimer, normal.thinkTimer * 0.25);
  assert.ok(Math.abs(easy.aimError / normal.aimError - 1.5) < 1e-9, `${easy.aimError} ${normal.aimError}`);
  assert.equal(Math.abs(hard.aimError), 0);
});

test('an easy pilot beats a normal one much less often, and a hard one more often, even in ships that need no aim', () => {
  // The Kraken fights with drones and the Warden with homing missiles: worse aim and slower reactions hardly weaken them.
  const wins = (id: string, skill: Skill) => {
    let won = 0;
    for (let seed = 0; seed < 20; seed++) {
      const me = seed % 2, w = fight(config, [id, id], me ? ['normal', skill] : [skill, 'normal'], 100 + seed);
      if (w.over && w.winner === me) won++;
    }
    return won;
  };
  for (const id of ['hive_kraken', 'stasis_warden']) assert.ok(wins(id, 'easy') <= 7, id);
  assert.ok(wins('talon_interceptor', 'hard') > 10);
});

test('a pilot that spares its energy attacks in bursts, and spends about its share', () => {
  // The enemy sits right in front of it and can't be hurt, so it always wants to fire.
  const spent = (energyShare: number) => {
    const w = new World(rules({ reactionTimeMultiplier: 1, aimErrorMultiplier: 0, energyShare }), [byId('iron_swarm'), byId('dominion_wedge')], { seed: 2 });
    const [s, t] = w.ships, pilot = new AIPilot(w, s, 'easy');
    let used = 0, bursts = 0, firing = false;
    for (let i = 0; i < 60 / w.dt; i++) {
      Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0), crew: s.crewMax });
      Object.assign(t, { x: 200, y: 1100, vx: 0, vy: 0, crew: t.crewMax });
      const { primary } = pilot.update(), before = s.energy;
      if (primary && !firing) bursts++;
      firing = primary;
      w.step([{ primary }]);
      used += Math.max(0, before - s.energy);
    }
    return { share: used / (60 * s.cfg.energy.regenPerSecond), bursts };
  };
  const half = spent(0.5), none = spent(0);
  assert.ok(half.share > 0.45 && half.share < 0.65, `${half.share}`);
  assert.ok(half.bursts > 3, `${half.bursts} bursts`);
  assert.ok(none.share < 0.1, `${none.share}`);
});

test('while it holds its fire, a pilot still gets out of danger, and keeps hold of a charging shot', () => {
  const holding = (id: string, place: (w: World) => void) => {
    const w = new World(still, [byId(id), byId('dominion_wedge')], { seed: 2 });
    Object.assign(w.ships[0], { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0) });
    Object.assign(w.ships[1], { x: 250, y: 1100, vx: 0, vy: 0 });
    place(w);
    const think = (hold: boolean) => { const p = new AIPilot(w, w.ships[0], 'easy'); p.holdingFire = hold; return p.think(); };
    return [think(false), think(true)];
  };
  const [free, held] = holding('iron_swarm', () => {});
  assert.deepEqual([free.primary, held.primary], [true, false]);
  // A jump away from the central body.
  const away = holding('chrome_raider', (w) => Object.assign(w.ships[0], { y: w.centralBody.r + w.ships[0].r + 30, vy: -100, angle: radians(Math.PI / 2) }));
  assert.deepEqual(away.map((d) => d.secondary), [true, true]);
  // The Red Marlin charges its shot: letting go would fire it.
  const charging = holding('red_marlin', (w) => { w.step([{ primary: true }]); Object.assign(w.ships[0], { x: 0, y: 1100, vx: 0, vy: 0 }); });
  assert.deepEqual(charging.map((d) => d.primary), [true, true]);
});
