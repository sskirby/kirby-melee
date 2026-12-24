// What the guest of an online game sees: the fight as it will be once the host has played the keys pressed just now.
//
// The host decides everything, and its word on a tick takes the whole way there and back (Lockstep.delayTicks). So
// the guest keeps two worlds: the one that the host has told it all about (`truth`, Lockstep.world), and a guess at what
// comes next (`world`), a few ticks ahead of it, which is what it draws and hears. The guess is played with our own keys as they
// are scheduled, and with the host's as far as we know them: beyond that, it goes on holding the last ones.
//
// When the host's word turns out to be something else, the guess is made afresh: a copy of the truth, played on
// silently to where the picture was. The ships glide to their new places (`drift`), and what happened in it that we
// had not foreseen is shown and heard then. Until the host says so nobody loses their ship (World.spares), as nothing
// could bring it back.

import { normAngle, times, turned, type Radians } from './angles.ts';
import { rampUp, shareClosed } from './curves.ts';
import { loadWorld, saveWorld } from './netstate.ts';
import { controlsOf, FIRE_BITS, pauseFlip, unpackInput, type Lockstep } from './net.ts';
import type { World } from './sim.ts';
import type { SimEvent } from './entities.ts';

/** How much faster or slower than time the guess goes on, to stay with the keys we have scheduled. */
const PACE = 0.1;
/** With this many more ticks than that to play it has fallen behind (our page stood still, say): it plays them at once. */
const BEHIND = 12;
/** And it goes on for this many ticks without any, while the input delay shrinks. */
const BEYOND = 4;
/** A key to fire counts as held, rather than tapped, once it has been down for this many ticks. */
const TAP = 18;
/** An event that a new guess has within this many ticks of where the last one had it is the same one. */
const SAME_WITHIN = 30;
/** How fast a ship glides to its new place: the rate of `approach`. */
const GLIDE = 12;
/** Further away than this, it is somewhere else altogether (a jump that never was, say): it is just shown there. In arena units. */
const GLIDE_FROM = 150;

/** How far from its place a ship is drawn. */
export interface Drift { x: number; y: number; angle: Radians }

/** What makes an event the same as one in another guess. (Not its place: that is what changes.) */
const nameOf = (ev: SimEvent) => [ev.type, 'id' in ev ? ev.id : '', 'owner' in ev ? ev.owner : '', 'slot' in ev ? ev.slot : '', 'phase' in ev ? ev.phase : '', 'what' in ev ? ev.what : ''].join();

/** What is shown only once the host has said so: a ship's end, and the fight's. */
const needsWord = (ev: SimEvent) => ev.type === 'over' || (ev.type === 'explosion' && ev.what === 'ship');

export class Foresight {
  readonly lock: Lockstep;
  /** The guess, to be drawn. */
  readonly world: World;
  /** The tick it plays next. */
  tick: number;
  /** How far each ship is drawn from its place, by its id. */
  readonly drift = new Map<number, Drift>();
  /** The part of a step that has gone by since its last one, in seconds. */
  acc = 0;
  /** How many times the guess was made afresh. */
  revisions = 0;
  /** Seconds of the fight played in the last frame. */
  played = 0;
  /** The keys it was played with, both players' packed, from the truth's next tick on. */
  private readonly guessed = new Map<number, number>();
  /** What it showed and at which tick, as long as the host may say otherwise. */
  private shown: { tick: number; name: string }[] = [];
  private paused: boolean;
  /** The truth's `loads` and its ships' fate when the guess was last made from it. */
  private loads: number;
  private lost: number;
  private readonly onEvent: (ev: SimEvent, world: World) => void;

  /** `world` is another world of the same match, in any state. */
  constructor(lock: Lockstep, world: World, onEvent: (ev: SimEvent, world: World) => void) {
    this.lock = lock;
    this.world = world;
    this.onEvent = onEvent;
    this.tick = lock.tick;
    this.paused = lock.paused;
    this.loads = lock.world.loads;
    this.lost = this.lostShips();
    loadWorld(world, saveWorld(lock.world));
    world.spares = true;
  }

  get truth(): World { return this.lock.world; }

  private lostShips(): number { return this.truth.ships.filter((s) => !s.alive).length; }

  /** Something happened in the truth: only what the guess leaves out is news. */
  confirmed(ev: SimEvent): void {
    if (!needsWord(ev)) return;
    const ship = ev.type === 'explosion' && this.world.ships.find((s) => s.id === ev.id);
    if (!ship) { this.onEvent(ev, this.world); return; }
    const here = { ...ev, x: ship.x, y: ship.y } as SimEvent; // where it is seen
    this.world.events.push(here);
    this.onEvent(here, this.world);
  }

  /** Both players' packed keys for each tick from the truth's next one up to `to`: what we know of them, and our guess at the rest. */
  private *keysTo(to: number): Generator<[number, [number, number]]> {
    const { inputs: [hosts, ours], own, tick } = this.lock;
    let host = hosts.get(tick - 1) ?? 0, mine = ours.get(tick - 1) ?? 0, known = true;
    for (let t = tick; t < to; t++) {
      const told = hosts.get(t);
      if (told === undefined && known) { known = false; host = this.holdsOn(host, t); }
      host = told ?? host;
      mine = ours.get(t) ?? own.get(t) ?? controlsOf(mine);
      yield [t, [host, mine]];
    }
  }

  /** The keys the host probably goes on holding from tick `t`, after `last`. One to fire that was only just pressed is more likely tapped: holding it would show a second shot that never comes. */
  private holdsOn(last: number, t: number): number {
    let held = controlsOf(last);
    for (let i = 2; i <= TAP && held & FIRE_BITS; i++) held &= ~FIRE_BITS | (this.lock.inputs[0].get(t - i) ?? 0);
    return held;
  }

  /** Whether the host's word is no longer what the guess was made from. */
  private wrong(): boolean {
    // (While a ship lives on by our leave only, every tick may bring word of its end.)
    if (this.loads !== this.truth.loads || this.lost !== this.lostShips() || this.world.spared || this.tick < this.lock.tick) return true;
    for (const [t, keys] of this.keysTo(this.tick)) if (this.guessed.get(t) !== both(keys)) return true;
    return false;
  }

  /** Call before the truth goes on, and after: make the guess afresh if it was wrong. */
  check(): void {
    for (const t of this.guessed.keys()) if (t < this.lock.tick) this.guessed.delete(t); else break;
    this.shown = this.shown.filter((s) => s.tick >= this.lock.tick);
    if (this.wrong()) this.revise();
  }

  /** From the truth, play on to where we were. */
  private revise(): void {
    const { world, lock } = this;
    this.revisions++;
    const before = world.ships.map((s) => ({ ...this.drawnAt(s), alive: s.alive }));
    const waiting = world.events;
    world.events = [];
    loadWorld(world, saveWorld(this.truth));
    this.loads = this.truth.loads;
    this.lost = this.lostShips();
    world.spared = false;
    this.paused = lock.paused;
    this.guessed.clear();
    const known = this.shown;
    this.shown = known.slice();
    const end = Math.max(this.tick, lock.tick);
    for (const [t, keys] of this.keysTo(end)) this.play(t, keys, known);
    this.tick = end;
    world.events.unshift(...waiting);
    world.ships.forEach((s, i) => {
      const was = before[i], x = world.arena.dx(s, was), y = world.arena.dy(s, was);
      if (!s.alive || !was.alive || Math.hypot(x, y) > GLIDE_FROM) this.drift.delete(s.id);
      else this.drift.set(s.id, { x, y, angle: normAngle(was.angle - s.angle) });
    });
  }

  /** Where a ship is drawn. */
  private drawnAt(s: { id: number; x: number; y: number; angle: Radians }): { x: number; y: number; angle: Radians } {
    const d = this.drift.get(s.id);
    return d ? { x: s.x + d.x, y: s.y + d.y, angle: turned(s.angle, d.angle) } : { x: s.x, y: s.y, angle: s.angle };
  }

  /** Play tick `t`. What happens in it is shown, unless it is among the `known` events, shown already. */
  private play(t: number, keys: [number, number], known: { tick: number; name: string }[] = []): void {
    const { world } = this;
    this.guessed.set(t, both(keys));
    if (pauseFlip(keys, this.paused) >= 0) this.paused = !this.paused;
    if (this.paused) return;
    const from = world.events.length;
    world.step(keys.map(unpackInput));
    for (const ev of world.events.splice(from)) {
      if (needsWord(ev)) continue;
      const name = nameOf(ev), same = known.filter((k) => k.name === name && Math.abs(k.tick - t) <= SAME_WITHIN);
      if (same.length) { known.splice(known.indexOf(same.reduce((a, b) => (Math.abs(b.tick - t) < Math.abs(a.tick - t) ? b : a))), 1); continue; }
      this.shown.push({ tick: t, name });
      world.events.push(ev);
      this.onEvent(ev, world);
    }
  }

  /** How far between the world's last two steps to draw it, 0 to 1. */
  get share(): number { return rampUp(this.acc, this.world.dt); }

  /** The truth is the host's ending now: show that, from where we are. */
  end(): void {
    this.check();
    this.drift.clear();
  }

  /** The match is over, and the ships drift on without keys. */
  coast(dt: number): void {
    this.drift.clear();
    for (this.acc += dt; this.acc >= this.world.dt; this.acc -= this.world.dt) this.world.step([]);
  }

  /** `dt` seconds go by: play on, up to the keys we have scheduled. `each` is called after every tick. */
  step(dt: number, each: () => void = () => {}): void {
    const { world, lock } = this, share = 1 - shareClosed(GLIDE, dt);
    for (const d of this.drift.values()) { d.x *= share; d.y *= share; d.angle = times(d.angle, share); }
    this.check();
    const ahead = lock.scheduledTo - this.tick - this.acc / world.dt;
    this.acc += dt * (1 + (ahead - dt / world.dt > 1 ? PACE : ahead - dt / world.dt < 0 ? -PACE : 0));
    const leap = Math.max(0, lock.scheduledTo - this.tick - BEHIND) > this.acc / world.dt ? lock.scheduledTo : 0;
    const from = this.tick;
    for (const [t, keys] of this.keysTo(Math.max(leap, Math.min(lock.scheduledTo + BEYOND, this.tick + Math.floor(this.acc / world.dt))))) {
      if (t < this.tick) continue;
      this.play(t, keys);
      this.tick++;
      each();
    }
    this.played = this.paused ? 0 : (this.tick - from) * world.dt;
    this.acc = leap ? 0 : Math.min(Math.max(0, this.acc - (this.tick - from) * world.dt), world.dt);
  }
}

const both = ([a, b]: readonly [number, number]) => a * 256 + b;
