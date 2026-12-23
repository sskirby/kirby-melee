// A stand-in for the Game (src/main.ts) that an OnlineSession runs in, for its unit tests: the
// picker's state, the world and which screen is up, with nothing drawn or heard. (The real one runs
// in bare-game.ts, one at a time: a room needs several.) What the session asks of it (Pick<Game, ...>
// below) does here what it does there, cut down to what other browsers can notice; the real Game's own side of online play
// (its keys, screens and config editor) is tested in e2e/online.spec.ts.
import { World } from '../../src/sim.ts';
import { Recording } from '../../src/replay.ts';
import { OnlineSession } from '../../src/online.ts';
import { RANDOM_SHIP } from '../../src/picks.ts';
import { drawTeam, teamFits, TeamMatch, type DuelResult } from '../../src/teams.ts';
import { NO_TALLY, withResult, type Tally } from '../../src/tally.ts';
import { isHazardLevel, type HazardLevel } from '../../src/hazard-level.ts';
import type { Game, GameState, Leaving, Overlay, PlayerPick, TweakInfo } from '../../src/main.ts';
import type { Mode } from '../../src/modes.ts';
import type { BrokerState, Channel } from '../../src/net.ts';
import type { Release } from '../../src/release.ts';
import type { Config, Input, ShipConfig } from '../../src/types.ts';

/** What the session uses as it is in the Game. (Of the sound, keys and editor it uses only a little, below.) */
type Shared = Pick<Game, 'config' | 'ownConfig' | 'tweaks' | 'state' | 'world' | 'acc' | 'picks' | 'mode' | 'hazardLevel' | 'teamMatch' | 'overlay'
  | 'online' | 'pauseChoice' | 'matchStats' | 'render' | 'setMode' | 'setHazardLevel' | 'showMenu' | 'useGameConfig' | 'ship' | 'shipById'
  | 'withinBudgets' | 'pickKeys' | 'resolveShips' | 'newWorld' | 'trackMatch' | 'beginPlaying' | 'endDuel' | 'showResult' | 'humanInput' | 'connectOnline'
  | 'leaveOnline' | 'keepRoom' | 'stayBehind' | 'showsMatch' | 'hidden' | 'notify' | 'opponentJoined' | 'toast' | 'holdSound' | 'recording' | 'resultWorld' | 'release' | 'tally'>;

const NO_KEYS: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };

export class FakeGame implements Shared {
  config: Config;
  /** This browser's own config, back in use once it leaves a host whose tweaks it played with. */
  ownConfig: Config;
  tweaks: TweakInfo;
  state: GameState = 'menu';
  world: World | null = null;
  recording: Recording | null = null;
  resultWorld: World | null = null;
  acc = 0;
  tally: Tally = NO_TALLY;
  picks: PlayerPick[];
  mode: Mode = 'duel';
  hazardLevel: HazardLevel = 'normal';
  teamMatch: TeamMatch | null = null;
  overlay: Overlay = 'menu';
  online: OnlineSession | null = null;
  pauseChoice = 0;
  matchStats = null;
  holdSound(): void {}
  editor = { saving: false };
  /** The room this browser went on to join by itself, if any. */
  joining: string | null = null;
  lobby = { open: (code: string) => { this.joining = code; }, comeBack: (code: string) => { this.joining = code; } };
  /** The keys held down here. */
  held: Input = NO_KEYS;
  keys = { player: (i: number): Input => (i === 0 ? this.held : NO_KEYS) };
  /** What the last toast said. */
  toastText: string | null = null;
  /** How the session last asked to leave: what the player is told, whether they are offered a reload, and whether their invite link still leads to the game. */
  left: { reason?: string } & Leaving | null = null;
  /** Why the other side is gone, while the fight or its result stays on screen, whether their invite link still leads to the game, and whether they are offered a reload. */
  parted: { reason: string } & Leaving | null = null;
  /** This browser's page is out of sight (see hide). */
  hidden = false;
  /** What the tab's title would have told a player looking elsewhere. */
  notices: string[] = [];
  /** Host: why the room is waiting for another player, and whether they can reach it; null once one has come. */
  awaiting: { reason: string; broker: BrokerState } | null = null;
  /** The world as each match ended, when its result came up. */
  endings: { winner: number | null; crew: number[] }[] = [];

  constructor(config: Config, tweaks: TweakInfo = {}) {
    this.config = this.ownConfig = config;
    this.tweaks = tweaks;
    const budget = this.withinBudgets(config.teams.defaultBudget);
    this.picks = [0, 1].map((i) => ({ ship: config.ships[i].id, human: i === 0, skill: 'normal' as const, budget, team: drawTeam(config.ships, budget, config.teams), sort: 'score' as const, filter: '' }));
  }

  /** The release this page runs: the tests' own, unless one says otherwise before it goes online. */
  release: Release = { id: 'one', at: 1 };
  readonly fightTweaked = 'no';

  render(): void {}
  /** How many matches it has counted. */
  tracked = 0;
  trackMatch(): void { this.tracked++; }
  notify(text: string | null): void {
    if (text === null) this.notices = [];
    else if (this.hidden) this.notices.push(text);
  }
  opponentJoined(): void { this.notify('Opponent joined!'); }
  toast(text: string): void { this.toastText = text; }
  humanInput(_i: number, keys: Input = NO_KEYS): Input { return keys; }

  shipById(id: string): ShipConfig | undefined { return this.config.ships.find((s) => s.id === id); }
  ship(id: string): ShipConfig {
    const cfg = this.shipById(id);
    if (!cfg) throw new Error(`no ship "${id}"`);
    return cfg;
  }
  withinBudgets(budget: number): number {
    const { minBudget, maxBudget } = this.config.teams;
    return Math.max(minBudget, Math.min(maxBudget, budget));
  }
  /** (Nobody picks by key here.) */
  pickKeys(): boolean { return false; }
  /** Random is always the last ship here. */
  resolveShips(): string[] { return this.picks.map((p) => (p.ship === RANDOM_SHIP ? this.config.ships.at(-1)!.id : p.ship)); }

  setMode(mode: unknown, { fromNet = false } = {}): void {
    if ((mode !== 'duel' && mode !== 'team') || mode === this.mode || (this.online?.watching && !fromNet)) return;
    this.mode = mode;
    for (const p of this.picks) p.ready = false;
    if (!fromNet) this.online?.settingChanged('mode');
  }

  setHazardLevel(level: unknown, { fromNet = false } = {}): void {
    if (!isHazardLevel(level) || level === this.hazardLevel || (this.online?.watching && !fromNet)) return;
    this.hazardLevel = level;
    for (const p of this.picks) p.ready = false;
    if (!fromNet) this.online?.settingChanged('hazards');
  }

  /** A player changed their own pick in the picker. */
  pick(change: Partial<PlayerPick>): void {
    Object.assign(this.picks[this.online!.me], { ready: false }, change);
    this.online!.sendPick();
  }

  useGameConfig({ game, ships, teams }: Parameters<Game['useGameConfig']>[0]): void {
    this.config = { ...this.config, game, ships, teams };
    this.world = null;
    this.teamMatch = null;
    for (const p of this.picks) {
      if (p.ship !== RANDOM_SHIP && !this.shipById(p.ship)) p.ship = ships[0].id;
      const budget = this.withinBudgets(p.budget);
      if (budget !== p.budget || !teamFits(p.team, budget, ships, teams)) Object.assign(p, { budget, team: drawTeam(ships, budget, teams) });
    }
  }

  /** (The menu's demo is left out.) */
  showMenu(): void {
    this.parted = null;
    this.teamMatch = null;
    this.picks.forEach((p, i) => { if (!this.online || i === this.online.me) p.ready = false; });
    if (this.online) this.online.lock = null;
    this.state = 'menu';
    this.overlay = 'menu';
    this.online?.sendPick();
  }

  newWorld(ships: ShipConfig[], humans: boolean[], seed?: number, start: { crew?: (number | null)[]; energy?: (number | null)[] } = {}): void {
    const setup = { game: this.config.game, ships, humans, options: { crew: start.crew, energy: start.energy, hazardLevel: this.hazardLevel } };
    this.world = new World(setup.game, ships, { ...setup.options, seed });
    this.recording = new Recording(setup, this.world);
    this.acc = 0;
  }

  beginPlaying(): void {
    this.state = 'playing';
    this.overlay = null;
  }

  endDuel(result: DuelResult): void {
    this.teamMatch!.record(result);
    if (this.teamMatch!.over) { this.showResult(); return; }
    this.state = 'between';
    this.overlay = 'between';
    if (this.online) this.online.next = null;
  }

  showResult(): void {
    this.state = 'over';
    this.overlay = 'over';
    this.tally = withResult(this.tally, (this.teamMatch ?? this.world)!.winner!);
    this.endings.push({ winner: this.world!.winner, crew: this.world!.ships.map((s) => s.crew) });
  }

  connectOnline(link: Channel, me: number, code: string): void {
    this.left = this.awaiting = null;
    if (!this.online?.waiting || this.online.link !== link) this.online = new OnlineSession(this as unknown as Game, link, me, code);
    const session = this.online;
    const reading = this.state === 'over' && !!this.parted;
    if (reading) this.parted = null;
    session.begin();
    if (session.gone) return;
    if (reading) session.sendPick();
    else this.showMenu();
  }

  get showsMatch(): boolean { return this.state !== 'menu'; }

  keepRoom(room: OnlineSession, reason: string, broker: BrokerState, stay: boolean): void {
    this.online = room;
    this.notify(null);
    this.hazardLevel = 'normal';
    for (const p of this.picks) p.ready = false;
    this.awaiting = { reason, broker };
    if (stay) { this.stayBehind(reason); room.syncView(); }
    else this.waitForNext();
  }

  waitForNext(): void {
    this.world = null;
    this.showMenu();
    this.overlay = 'online';
  }

  stayBehind(reason: string, may: Leaving = {}): void {
    this.parted = { reason, keepInvite: may.keepInvite, ...may };
    if (this.state === 'playing') this.state = this.overlay = 'stopped';
  }

  /** The player looks elsewhere, or (`hidden` false) back at the page. */
  hide(hidden = true): void {
    this.hidden = hidden;
    this.online?.sightChanged();
  }

  leaveOnline(how: { reason?: string } & Leaving = {}): void {
    const o = this.online;
    this.online = null;
    o?.close();
    if (o) this.tally = NO_TALLY;
    this.left = how;
    this.hazardLevel = 'normal';
    if (this.config.game !== this.ownConfig.game) this.useGameConfig(this.ownConfig);
    this.showMenu();
  }

  /** One frame, as the real loop plays an online match. */
  tick(dt: number): void {
    if (this.hidden) return; // the browser asks for no frames then
    const lock = this.online?.lock;
    if (lock && this.state === 'over') lock.flush();
    if (lock && this.state === 'playing') this.online!.step(lock, dt);
  }
}
