// The campaign: an ark ship explores a map of hexes turn by turn (config/campaign.json). It takes places from the
// Dominion, turns the metal and crew it finds into ships, and has to beat the flagship before or when it comes.
//
// A turn: move the ark, do one thing at the place it is on, build and crew ships at any time, end the turn.
// `Campaign` has the rules and nothing of how battles are flown: `battle` says what the next one starts with, and
// `settle` takes how it ended. Everything that changes is in `state`, plain JSON that a browser can keep (`parseCampaign`).
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import { upgraded } from './gauntlet.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from './hex.ts';
import { starters } from './sides.ts';
import { clamp, makeRng, type Rng } from './util.ts';
import type { HazardLevel } from './hazard-level.ts';
import type { World } from './sim.ts';
import type { Skill } from './skill.ts';
import type { CampaignConfig, CampaignGoods, CampaignGuards, CampaignOption, CampaignPlace, FittedShip, ShipConfig } from './types.ts';

/** A ship of the ark's fleet, with the crew it has left. */
export interface FleetShip { id: string; crew: number }

/** A place on the map. */
export interface Place extends Hex {
  /** Which of the config's places it is. */
  kind: string;
  name: string;
  /** The ships (ids) that guard each of its options. */
  guards: string[][];
  /** The ark's people hold it. */
  held: boolean;
  /** The ark has been there, so the player knows what it gives. */
  visited?: boolean;
}

/** What the battle that is on is for: an option of the place where the ark is, or the flagship. */
export type Cause = { option: number } | 'flagship';

export interface CampaignState {
  version: 1;
  seed: number;
  /** How wide the map is: `seen` counts by it. */
  width: number;
  turn: number;
  metal: number;
  crew: number;
  alarm: number;
  ark: Hex;
  /** Where the ark was before its last move: it falls back there from a lost battle. */
  from: Hex;
  /** How many hexes the ark has gone this turn. */
  moved: number;
  /** The ark has done something at a place this turn, which ends its moves. */
  acted: boolean;
  fleet: FleetShip[];
  /** The ships (ids) it can build. */
  blueprints: string[];
  /** The hexes that are uncovered, as places in a list of all, row by row. */
  seen: number[];
  /** Places it knows are there, seen or not, as places in `places`. */
  noticed: number[];
  places: Place[];
  flagship: Hex;
  /** Who flies with the flagship (ids). */
  escorts: string[];
  battle: Cause | null;
  /** How many battles there have been. */
  battles: number;
  over: 'won' | 'lost' | null;
}

/** What a battle starts with: the player's side is 0, and player 0 flies the first ship. */
export interface CampaignBattle {
  /** The ships that start, in the order of the players. */
  ships: FittedShip[];
  sides: number[];
  teamFleets: FittedShip[][];
  skills: Skill[];
  hazards: HazardLevel;
  seed: number;
}

/** What came of the last thing that was done, for the player to read. */
export interface Outcome {
  metal: number;
  crew: number;
  blueprints: string[];
  /** Ships (ids) of the fleet that were lost. */
  lost: string[];
}

/** How far apart the seeds of a campaign's battles are. */
const SEED_STEP = 7919;
/** Sets the draws of blueprints apart from those of the map and the battles. */
const BLUEPRINT_SEED = 0xb1e;

export class Campaign {
  readonly rules: CampaignConfig;
  readonly ships: readonly ShipConfig[];
  readonly state: CampaignState;
  private readonly hexes: readonly Hex[];

  /** Go on with a campaign from its state. */
  constructor(rules: CampaignConfig, ships: readonly ShipConfig[], state: CampaignState) {
    this.rules = rules;
    this.ships = ships;
    this.state = state;
    this.hexes = hexesOf(rules.map);
  }

  /** A new campaign, on the map that this seed gives. */
  static start(rules: CampaignConfig, ships: readonly ShipConfig[], seed: number): Campaign {
    const rng = makeRng(seed), { width, height } = rules.map;
    // The ark starts at the left, in the middle rows, and the flagship is at the right.
    const ark = { row: Math.floor(rng.range(height * 0.3, height * 0.7)), col: 1 };
    const flagship = { row: Math.floor(rng.range(1, height - 1)), col: width - 2 };
    const mine = rules.start.ships.flatMap((id) => ships.find((s) => s.id === id) ?? []).slice(0, rules.ark.docks);
    const fleet = mine.length ? mine : [cheapest(ships)];
    const campaign = new Campaign(rules, ships, {
      version: 1, seed: seed >>> 0, width, turn: 1, metal: rules.start.metal, crew: rules.start.crew, alarm: 0,
      ark, from: ark, moved: 0, acted: false,
      fleet: fleet.map(({ id, crew }) => ({ id, crew })), blueprints: [...new Set(fleet.map((s) => s.id))],
      seen: [], noticed: [], places: drawPlaces(rules, ships, ark, flagship, rng), flagship,
      escorts: drawGuards(rules.flagship.escorts, rng(), rules, ships, rng), battle: null, battles: 0, over: null,
    });
    campaign.look();
    return campaign;
  }

  // -------------------------------------------------------------- the map

  /** The place at this hex, if there is one, known or not. */
  placeAt(at: Hex): Place | undefined { return this.state.places.find((p) => sameHex(p, at)); }
  isSeen({ row, col }: Hex): boolean { return this.state.seen.includes(row * this.rules.map.width + col); }
  /** Is it known that something is at this place, even if not what? */
  isNoticed(place: Place): boolean { return this.state.noticed.includes(this.state.places.indexOf(place)); }
  /** Does the player know what a place gives? Only once the ark has been there: finding out is what exploring is for. */
  isKnown(place: Place): boolean { return !!place.visited || place.held || sameHex(place, this.state.ark); }
  /** What the config says of a place. */
  kindOf(place: Place): CampaignPlace { return this.rules.places.find((p) => p.id === place.kind)!; }

  /** Uncover what the ark sees from where it is, and notice what is a little further. */
  private look(): void {
    const { state, rules: { ark } } = this, here = this.placeAt(state.ark);
    if (here) here.visited = true;
    this.hexes.forEach((h, i) => { if (hexDistance(h, state.ark) <= ark.sight && !state.seen.includes(i)) state.seen.push(i); });
    state.places.forEach((p, i) => { if (hexDistance(p, state.ark) <= Math.max(ark.sight, ark.signals) && !state.noticed.includes(i)) state.noticed.push(i); });
  }

  /** The flagship is on its way: nothing is left but to get ready for it. */
  get hunted(): boolean { return this.state.alarm >= this.rules.alarm.max; }
  /** May the player do anything on the map now? */
  private get free(): boolean { return !this.state.over && !this.state.battle; }

  /** How many hexes the ark can still go this turn. */
  get movesLeft(): number {
    return !this.free || this.hunted || this.state.acted ? 0 : Math.max(0, this.rules.ark.moves - this.state.moved);
  }

  canMove(to: Hex): boolean {
    const steps = hexDistance(this.state.ark, to);
    return steps > 0 && steps <= this.movesLeft && this.hexes.some((h) => sameHex(h, to));
  }

  /** Move the ark. Returns whether it could. */
  move(to: Hex): boolean {
    if (!this.canMove(to)) return false;
    const { state } = this;
    state.moved += hexDistance(state.ark, to);
    state.from = state.ark;
    state.ark = { row: to.row, col: to.col };
    this.look();
    return true;
  }

  // -------------------------------------------------------------- what to do there

  /** The place that the ark is on, while there is still something to do there. */
  get here(): Place | undefined {
    const place = this.placeAt(this.state.ark);
    return place?.held ? undefined : place;
  }

  /** What the ark can do where it is now. */
  get options(): readonly CampaignOption[] {
    return this.here && this.free && !this.hunted && !this.state.acted ? this.kindOf(this.here).options : [];
  }

  /** Can the ark take on the flagship now? */
  get canAttackFlagship(): boolean { return this.free && (this.hunted || (!this.state.acted && sameHex(this.state.ark, this.state.flagship))); }

  /**
   * Do one of the options. If someone is there to stop it, a battle begins (`battle`), and `settle` ends it.
   * Otherwise it is done at once. Returns what came of it, 'battle', or null if it can't be done.
   */
  act(option: number): Outcome | 'battle' | null {
    if (!this.options[option] || this.needsShips(option)) return null;
    if (this.here!.guards[option].length) {
      this.begin({ option });
      return 'battle';
    }
    this.state.acted = true;
    return this.gain(option, []);
  }

  /** Is this option of the place out of the question without a ship? So too if there might be an ambush, which the player can't know. */
  needsShips(option: number): boolean {
    const { guards } = this.options[option] ?? {};
    return !this.state.fleet.length && !!guards && ((guards.chance ?? 1) < 1 || this.here!.guards[option].length > 0);
  }

  /** Begin the last battle. Without a ship left it is lost at once. Returns whether there is one to fly. */
  attackFlagship(): boolean {
    if (!this.canAttackFlagship) return false;
    if (!this.state.fleet.length) {
      if (this.hunted) this.state.over = 'lost';
      return false;
    }
    this.begin('flagship');
    return true;
  }

  private begin(cause: Cause): void {
    this.state.acted = true;
    this.state.battle = cause;
    this.state.battles++;
  }

  /** What an option brings, once nobody is in the way. `beaten`: the ships that were. */
  private gain(option: number, beaten: string[]): Outcome {
    const { state } = this, place = this.here!, kind = this.kindOf(place), { gives = {}, holds } = kind.options[option];
    const { metal = 0, crew = 0 } = gives, blueprints = this.learn(gives.blueprints ?? 0, beaten);
    state.metal += metal;
    state.crew += crew;
    state.blueprints.push(...blueprints);
    this.alert(kind.alarm);
    if (holds) place.held = true;
    else {
      const gone = state.places.indexOf(place);
      state.places.splice(gone, 1);
      state.noticed = state.noticed.filter((i) => i !== gone).map((i) => (i > gone ? i - 1 : i));
    }
    return { metal, crew, blueprints, lost: [] };
  }

  /** Blueprints that are new to the ark: of these ships first, then of any. */
  private learn(count: number, beaten: string[]): string[] {
    const { blueprints, seed, turn, ark } = this.state, rng = makeRng(seed + turn * SEED_STEP + ark.row * 101 + ark.col + BLUEPRINT_SEED);
    const fresh = (ids: string[]) => shuffled([...new Set(ids)].filter((id) => !blueprints.includes(id)), rng);
    return [...new Set([...fresh(beaten), ...fresh(this.ships.map((s) => s.id))])].slice(0, count);
  }

  private alert(by: number): void { this.state.alarm = Math.min(this.rules.alarm.max, this.state.alarm + by); }

  // -------------------------------------------------------------- battles

  /** The flagship as it is now, weaker for every place held that keeps it strong. */
  get flagship(): FittedShip {
    const { ship, multiply } = this.rules.flagship;
    const weaker = this.state.places.flatMap((p) => (p.held ? this.kindOf(p).weakens ?? [] : []));
    return [multiply, ...weaker].reduce<FittedShip>(upgraded, this.shipOf(ship) ?? cheapest(this.ships));
  }

  /** The battle that is on, as it starts: the same however often it is asked for, so a page that is loaded again can't change it. */
  get battle(): CampaignBattle | null {
    const { battle, fleet, places, escorts, seed, battles, ark } = this.state;
    if (!battle) return null;
    const last = battle === 'flagship', place = places.find((p) => sameHex(p, ark));
    const { skill, hazards } = last ? this.rules.flagship.escorts : this.kindOf(place!).options[battle.option].guards!;
    const theirs = this.shipsOf(last ? escorts : place!.guards[battle.option]);
    const teamFleets = [fleet.map(({ id, crew }) => ({ ...this.shipOf(id)!, aboard: crew })), last ? [this.flagship, ...theirs] : theirs];
    const sides = teamFleets.flatMap((ships, side) => ships.slice(0, this.rules.wing).map(() => side));
    return {
      ships: starters(teamFleets, sides), sides, teamFleets, hazards, seed: (seed + battles * SEED_STEP) >>> 0,
      skills: sides.map((side) => (side ? skill : 'normal')),
    };
  }

  /** The battle is over, with this much crew left in each ship of both sides (`crewLeft`). Returns what came of it. */
  settle([ours, theirs]: readonly (readonly number[])[]): Outcome {
    const { state } = this, cause = state.battle;
    if (!cause) throw new Error('There is no battle to settle.');
    state.battle = null;
    const lost = state.fleet.filter((_, i) => !(ours[i] > 0)).map((s) => s.id);
    let rescued = 0;
    state.fleet = state.fleet.flatMap((s, i) => {
      // (Crew that it took from others and has no place for go to the ark.)
      const full = this.shipOf(s.id)!.crew;
      rescued += Math.max(0, ours[i] - full);
      return ours[i] > 0 ? [{ id: s.id, crew: Math.min(full, ours[i]) }] : [];
    });
    state.crew += rescued;
    const left = <T>(ships: T[], crew: readonly number[]) => ships.filter((_, i) => crew[i] > 0);
    const none = { metal: 0, crew: rescued, blueprints: [], lost };
    if (cause === 'flagship') {
      const [flagship, ...escorts] = theirs;
      // (It wins the campaign even if nobody lives to see it, or an escort does.)
      if (!(flagship > 0)) state.over = 'won';
      else if (this.hunted && !state.fleet.length) state.over = 'lost';
      else { state.escorts = left(state.escorts, escorts); this.fallBack(); }
      return none;
    }
    const place = this.here!, guards = place.guards[cause.option];
    place.guards[cause.option] = left(guards, theirs);
    if (!state.fleet.length || place.guards[cause.option].length) { this.fallBack(); return none; }
    const gained = this.gain(cause.option, guards);
    return { ...gained, crew: gained.crew + rescued, lost };
  }

  private fallBack(): void {
    this.state.ark = this.state.from;
    this.look();
  }

  // -------------------------------------------------------------- the fleet

  private shipOf(id: string): ShipConfig | undefined { return this.ships.find((s) => s.id === id); }
  private shipsOf(ids: readonly string[]): ShipConfig[] { return ids.flatMap((id) => this.shipOf(id) ?? []); }

  /** The ships that start in the next battle. */
  get wing(): ShipConfig[] { return this.shipsOf(this.state.fleet.slice(0, this.rules.wing).map((s) => s.id)); }

  /** What building a ship takes: metal for its balance score, and a full crew. */
  costOf(id: string): Required<CampaignGoods> {
    const { score, crew } = this.shipOf(id)!;
    return { metal: Math.ceil(score), crew };
  }

  canBuild(id: string): boolean {
    const { fleet, blueprints, metal, crew } = this.state;
    if (!this.free || fleet.length >= this.rules.ark.docks || !blueprints.includes(id)) return false;
    const cost = this.costOf(id);
    return metal >= cost.metal && crew >= cost.crew;
  }

  build(id: string): boolean {
    if (!this.canBuild(id)) return false;
    const { state } = this, cost = this.costOf(id);
    state.metal -= cost.metal;
    state.crew -= cost.crew;
    state.fleet.push({ id, crew: cost.crew });
    return true;
  }

  /** Send people from the ark to a ship that has lost some, as many as it needs or there are. Returns how many went. */
  fill(ship: FleetShip): number {
    const { state } = this;
    if (!this.free || !state.fleet.includes(ship)) return 0;
    const sent = clamp(this.shipOf(ship.id)!.crew - ship.crew, 0, state.crew);
    ship.crew += sent;
    state.crew -= sent;
    return sent;
  }

  /** Put a ship first in the fleet: the one the player flies. */
  lead(ship: FleetShip): void {
    const { state } = this;
    if (this.free && state.fleet.includes(ship)) state.fleet = [ship, ...state.fleet.filter((s) => s !== ship)];
  }

  // -------------------------------------------------------------- turns

  /** What comes in each turn: from the ark itself, and from the places that are held. */
  get income(): Required<CampaignGoods> {
    const { eachTurn } = this.rules.ark, held = this.state.places.filter((p) => p.held).map((p) => this.kindOf(p).eachTurn ?? {});
    return { metal: held.reduce((sum, g) => sum + (g.metal ?? 0), eachTurn.metal), crew: held.reduce((sum, g) => sum + (g.crew ?? 0), eachTurn.crew) };
  }

  /** End the turn. Returns whether it could: not in a battle, nor once the flagship has come. */
  endTurn(): boolean {
    if (!this.free || this.hunted) return false;
    const { state } = this, { metal, crew } = this.income;
    state.metal += metal;
    state.crew += crew;
    state.turn++;
    state.moved = 0;
    state.acted = false;
    this.alert(this.rules.alarm.eachTurn);
    return true;
  }
}

const cheapest = (ships: readonly ShipConfig[]): ShipConfig => ships.reduce((a, b) => (b.score < a.score ? b : a));

function shuffled<T>(list: readonly T[], rng: Rng): T[] {
  return list.map((item) => ({ item, at: rng() })).sort((a, b) => a.at - b.at).map(({ item }) => item);
}

/** Draw the ships that guard something this far (0 to 1) along the way to the flagship. */
function drawGuards({ chance = 1, ships: [few, many], score: [min, max] }: CampaignGuards, near: number, { dominion }: CampaignConfig, ships: readonly ShipConfig[], rng: Rng): string[] {
  const come = rng() < chance, count = Math.round(few + (many - few) * near);
  const theirs = ships.filter((s) => dominion.includes(s.id)), pool = theirs.length ? theirs : ships;
  const off = (s: ShipConfig) => Math.max(0, min - s.score, s.score - max), least = Math.min(...pool.map(off));
  const fit = pool.filter((s) => off(s) === least);
  // (Drawn even if they don't come, so that a chance that is changed moves nothing else on the map.)
  const drawn = Array.from({ length: count }, () => fit[Math.floor(rng() * fit.length)].id);
  return come ? drawn : [];
}

/** Put the config's places on the map. */
function drawPlaces(rules: CampaignConfig, ships: readonly ShipConfig[], ark: Hex, flagship: Hex, rng: Rng): Place[] {
  const { spacing } = rules.map, places: Place[] = [];
  const along = (h: Hex) => hexDistance(h, ark) / (hexDistance(h, ark) + hexDistance(h, flagship));
  for (const kind of rules.places) {
    const names = shuffled(kind.names, rng);
    for (let i = 0; i < kind.count; i++) {
      const taken = [ark, flagship, ...places];
      const room = (h: Hex) => Math.min(...taken.map((t) => hexDistance(h, t)));
      const open = shuffled(hexesOf(rules.map).filter((h) => room(h) > 0), rng);
      const inRange = open.filter((h) => along(h) >= kind.where[0] && along(h) <= kind.where[1]);
      // With no room as far apart as they should be, or at the right distance, anywhere will do. A full map gets no more.
      const at = inRange.find((h) => room(h) >= spacing) ?? inRange[0] ?? open[0];
      if (!at) return places;
      places.push({
        ...at, kind: kind.id, name: names[i % names.length], held: false,
        guards: kind.options.map((o) => (o.guards ? drawGuards(o.guards, along(at), rules, ships, rng) : [])),
      });
    }
  }
  return places;
}

/**
 * How much crew each ship of a side has left after a battle, in the order of its fleet: 0 for those that were lost, and
 * all they came with for those that never flew. Crew still out in drones fly home.
 */
export function crewLeft(world: World, side: number): number[] {
  const flown = world.ships.filter((s) => s.side === side), last = Math.max(...flown.map((s) => s.nth));
  const fleet: readonly FittedShip[] = world.fleets[world.ships.indexOf(flown[0])];
  return fleet.map((cfg, nth) => {
    if (nth > last) return cfg.aboard ?? cfg.crew;
    const ship = flown.find((s) => s.nth === nth && s.alive);
    if (!ship) return 0;
    const out = world.drones.filter((d) => d.alive && d.owner === ship && d.ab.crewFromShip).reduce((sum, d) => sum + Math.max(0, Math.round(d.crew)), 0);
    return Math.min(ship.crewMax, Math.max(1, ship.crew + out));
  });
}

// -------------------------------------------------------------- saved campaigns

/** A campaign that was kept as text, to go on with, or null if it makes no sense, or no longer does under these rules. */
export function parseCampaign(text: string | null, rules: CampaignConfig, ships: readonly ShipConfig[]): Campaign | null {
  let s: CampaignState;
  try { s = JSON.parse(text ?? 'null'); } catch { return null; }
  try { if (!fits(s, rules, ships)) return null; } catch { return null; } // (something is missing in it)
  // (A ship may have room for fewer than it had, after a tweak or in a newer release.)
  s.fleet = s.fleet.map(({ id, crew }) => ({ id, crew: Math.min(crew, ships.find((ship) => ship.id === id)!.crew) }));
  // (A campaign kept by a release that didn't keep track of where the ark has been.)
  const here = s.places.find((p) => sameHex(p, s.ark));
  if (here) here.visited = true;
  return new Campaign(rules, ships, s);
}

/** Is this the state of a campaign that these rules could have come to? May throw if it is nothing like one. */
function fits(s: CampaignState, rules: CampaignConfig, ships: readonly ShipConfig[]): boolean {
  const { width, height } = rules.map;
  const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  const amount = (n: unknown) => Number.isFinite(n) && (n as number) >= 0; // (a tweaked ship may take half a crew member)
  const onMap = (h: Hex) => count(h.row) && count(h.col) && h.row < height && h.col < width;
  const shipIds = (ids: string[]) => ids.every((id) => ships.some((ship) => ship.id === id));
  const kind = (p: Place) => rules.places.find((k) => k.id === p.kind);
  const here = s.places.find((p) => sameHex(p, s.ark));
  return s.version === 1 && s.width === width && [s.seed, s.turn, s.moved, s.battles].every(count) && [s.metal, s.crew, s.alarm].every(amount)
    && typeof s.acted === 'boolean' && [s.ark, s.from, s.flagship].every(onMap)
    && shipIds(s.fleet.map((f) => f.id)) && s.fleet.every((f) => Number.isFinite(f.crew) && f.crew > 0)
    && shipIds(s.blueprints) && shipIds(s.escorts)
    && s.seen.every((i) => count(i) && i < width * height) && s.noticed.every((i) => count(i) && i < s.places.length)
    && s.places.every((p) => onMap(p) && typeof p.name === 'string' && typeof p.held === 'boolean' && [undefined, true, false].includes(p.visited) && kind(p)?.options.length === p.guards.length && p.guards.every(shipIds)
      && p.guards.every((g, i) => !g.length || !!kind(p)!.options[i].guards))
    && [null, 'won', 'lost'].includes(s.over)
    && (s.battle === null || (s.fleet.length > 0 && (s.battle === 'flagship' || (!!here && !here.held && here.guards[s.battle.option]?.length > 0))));
}
