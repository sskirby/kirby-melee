// Watching a fight again: what was pressed on every step of it (Recording), and playing that
// back (Replay). A fight comes out the same from the same seed and keys, so nothing else is kept.
// No DOM or three.js in here: Game (src/main.ts) shows a replay, on the result screen's behalf.

import { AIPilot } from './ai.ts';
import { packInput, unpackInput } from './net.ts';
import { saveWorld, type WorldState } from './netstate.ts';
import { World, type WorldOptions } from './sim.ts';
import type { Skill } from './skill.ts';
import type { GameConfig, Input, ShipConfig } from './types.ts';

/** What a fight is built from, but for its seed. */
export interface FightSetup {
  game: GameConfig;
  ships: ShipConfig[];
  /** Which ships people fly: the computer flies the others. */
  humans: boolean[];
  /** How well the computer flies each of those (default normal). */
  skills?: Skill[];
  options: Omit<WorldOptions, 'seed'>;
}

/** The host plays at most a frame's steps past the end of a fight before it says how it ended (OnlineSession.step). */
const STEPS_PAST_END = 30;

/** The keys of a fight, taken down as it is played. */
export class Recording {
  readonly setup: FightSetup;
  /** The world the fight is played in. */
  readonly world: World;
  /** Every ship's packed keys, step after step. */
  private readonly keys: number[] = [];
  /** The world after the fight ended, and after each of the steps that came then: the host's ending is one of these, if we agree. */
  private readonly endings: string[] = [];
  /** The host's ending replaced the world, and changed nothing. */
  private confirmed = false;

  constructor(setup: FightSetup, world: World) {
    this.setup = setup;
    this.world = world;
  }

  /** How many steps it has. */
  get steps(): number { return this.keys.length / this.world.ships.length; }

  /** Call before each step of the world, with every ship's packed keys. Online, steps may come after the end: they aren't part of the fight. */
  add(keys: number[]): void {
    if (!this.world.over) this.keys.push(...keys);
    else if (this.endings.length < STEPS_PAST_END) this.endings.push(this.saved());
  }

  /** As `add`, with the keys not packed yet. */
  addInputs(inputs: Partial<Input>[]): void { this.add(inputs.map((i) => packInput(i as Input))); }

  private saved(): string { return JSON.stringify(saveWorld(this.world)); }

  /** Online, call before the host's ending replaces the world: if ours ended the same way, the recording still holds. */
  hostEnding(state: WorldState): void {
    this.confirmed = !this.world.loads && [...this.endings, this.saved()].includes(JSON.stringify(state));
  }

  /** It leads to the fight's deciding blow, with no other world loaded on the way (a resync, or arriving mid-match), which no keys lead to. */
  get complete(): boolean {
    return this.steps > 0 && this.world.endTimer !== null && (this.world.loads === 0 || this.confirmed);
  }

  /** Ship i's keys on a step. */
  at(step: number, i: number): Input { return unpackInput(this.keys[step * this.world.ships.length + i]); }
}

/** A recorded fight, played again in a world of its own. */
export class Replay {
  readonly recording: Recording;
  readonly world: World;
  /** The first step to show. */
  readonly from: number;
  paused = false;
  slow = false;
  private step = 0;
  /**
   * The computer's pilots fly again, though what they pressed is recorded: they draw from the
   * world's random numbers, and without them everything else would draw others.
   */
  private readonly pilots: (AIPilot | null)[];

  /** `seconds`: how much of the end to show, counted back from when the world stops waiting to show the result. */
  constructor(recording: Recording, seconds = Infinity) {
    this.recording = recording;
    const { game, ships, humans, skills, options } = recording.setup;
    this.world = new World(game, ships, { ...options, seed: recording.world.seed });
    this.pilots = this.world.ships.map((s, i) => (humans[i] ? null : new AIPilot(this.world, s, skills?.[i])));
    this.from = Math.max(0, recording.steps - Math.round(seconds / this.world.dt));
  }

  /** It has got to the part to show. */
  get ready(): boolean { return this.step >= this.from; }
  get over(): boolean { return this.step >= this.recording.steps; }

  /** Play the fight's next step. */
  advance(): void {
    if (this.over) return;
    const inputs = this.pilots.map((p, i) => p?.update() ?? this.recording.at(this.step, i));
    this.world.step(inputs);
    this.step++;
  }

  /** Play on towards the part to show, unseen, for about `ms` milliseconds at most: a long fight can take a phone a second. */
  catchUp(ms: number): void {
    for (const end = performance.now() + ms; !this.ready && performance.now() < end;) this.advance();
    this.world.drainEvents(); // what happened on the way is not for showing
  }
}
