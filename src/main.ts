// Browser entry point: loads config, runs the menu, matches, HUD and game loop.

import { fromTweaks, loadConfig, browserReadJson, DownloadError, readJsonWithin } from './config.ts';
import { describeProblems, type Problem } from './schema.ts';
import { TweakStore, countFightFiles, tweakedReadJson } from './tweaks.ts';
import { clearStarting, markStarting, neverStarted } from './starting.ts';
import { ConfigEditor } from './editor.ts';
import { MAX_BODIES, World } from './sim.ts';
import { isHazardLevel, type HazardLevel } from './hazard-level.ts';
import { isSkill, type Skill } from './skill.ts';
import { firstVisit, homeHintClosed, loadBestRuns, loadHazardLevel, loadLocalChoices, saveBestRun, saveHazardLevel, saveHomeHintClosed, saveLocalChoices, saveRoomToReopen, takeRoomToReopen, type LocalChoices, type PlayerChoice, type RoomToReopen } from './choices.ts';
import { AIPilot } from './ai.ts';
import { NoWebGLError, Renderer } from './render.ts';
import { Keyboard, watchLookAway, watchTouch } from './input.ts';
import { needsHomeScreen, ScreenLight, watchFullScreen } from './screen.ts';
import { boundKeys } from './key-names.ts';
import { headingOff, steerToward } from './touch.ts';
import { circleMeetsBox } from './ui-layout.ts';
import { statMultiplier } from './sim/ships.ts';
import { isPowered } from './sim/abilities.ts';
import { times, turnIn } from './angles.ts';
import { Sound } from './audio.ts';
import { resultCue } from './fight-cues.ts';
import { DIALOG_GRACE_SECONDS, forgetInvite, invitedTo, OnlineLobby, OnlineSession } from './online.ts';
import { MatchStats, NetStats, asReported, countEvent, loadErrorReporting, reportDuel, reportedShip, reportError, reportMatch, setOwnShips, startTelemetry } from './telemetry.ts';
import { drawTeam, teamFits, TeamMatch } from './teams.ts';
import { GauntletRun, type RunRecord } from './gauntlet.ts';
import { forSeats, NO_TALLY, withResult, type Tally } from './tally.ts';
import { Recording, Replay, type FightSetup } from './replay.ts';
import { mountUi, renderFatal, netInfoText } from './ui.tsx';
import { rampUp } from './curves.ts';
import { isMode, MODES, type Mode } from './modes.ts';
import { clock } from './util.ts';
import { isFilter, isShipSort, listShips, RANDOM_SHIP, stepPick, type ShipSort } from './picks.ts';
import type { Ui } from './ui.tsx';
import { normalizeCode, type BrokerState, type Channel, type NetLink } from './net.ts';
import { RELEASE, type Release } from './release.ts';
import type { DuelResult } from './teams.ts';
import type { Color, Config, Input, PlayerKeys, ReadJson, ShipConfig, Slot, TweakFiles } from './types.ts';

/** The one element matching `sel`; the page always has it (index.html). */
function $<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`index.html has no ${sel}`);
  return el;
}

/** No ships, for `Renderer.revealCloaked` outside a local pause. */
const NO_SHIPS: ReadonlySet<number> = new Set();

/** How long a frame may spend getting a replay to the part it shows, in milliseconds. */
const REPLAY_CATCH_UP_MS = 40;
/** How fast a replay in slow motion plays. */
const SLOW_MOTION = 0.5;
/** How long Esc is held where that does more than a tap (HeldAction). */
const HOLD_SECONDS = 1;

/** The game stops for good once this many frames have failed without STEADY_SECONDS of good ones since. (Not in a row: many a frame does nothing that could fail.) */
const MOST_FAILED_FRAMES = 10;
const STEADY_SECONDS = 1;
/** No more kinds of error than this are reported from failed frames, besides the one that stops the game. */
const MOST_REPORTED = 5;
/** The game is up once a frame comes this soon after the one before, in milliseconds: slower than that, its buttons can hardly be pressed. */
const UP_WITHIN_MS = 1000;
/** Someone who leaves the page this soon after the game started, in milliseconds, wasn't driven away by a page that hung. */
const LEFT_WITHIN_MS = 5000;

/** What holding Esc does: leave a team battle, between its duels, or give up on a silent opponent, as the host of a match that stands still. */
export type HeldAction = 'leave' | 'stopWaiting';

/** 'stopped': an online fight that stands still for good, as the other side has gone. */
export type GameState = 'menu' | 'playing' | 'paused' | 'between' | 'over' | 'stopped';
export type Overlay = 'menu' | 'pause' | 'over' | 'replay' | 'between' | 'gauntlet' | 'online' | 'tweaks' | 'stopped' | null;
/** One player's column of the menu. */
export interface PlayerPick {
  ship: string;          // a ship id, or RANDOM_SHIP
  human: boolean;
  skill: Skill;          // how well the computer flies, when it does
  budget: number;
  team: string[];
  ready?: boolean;
  /** How this column's ship list is sorted, and what was typed to filter it. Only this browser's view of it: never sent online. */
  sort: ShipSort;
  filter: string;
}

/** Saved config tweaks in use this visit. */
export interface TweakInfo { files?: TweakFiles; tweaked?: number; tweaksOff?: boolean; saved?: number }

/** What a player may do about an online game that ended. */
export interface Leaving {
  /** The invite link still leads to the room. */
  keepInvite?: boolean;
  /** Reload: this copy of the game is an old one... */
  reload?: boolean;
  /** ...and it is the host's: the reload opens this room again. */
  reopen?: RoomToReopen;
  /** Wait for the host to reload, and join this room again. */
  rejoin?: string;
}

type Controller = { human: number } | { ai: AIPilot };
/** `tweaks`: how many tweaked files they come from (countFightFiles). */
type GameFiles = Pick<Config, 'game' | 'ships' | 'teams'> & { gauntlet?: Config['gauntlet']; tweaks?: number };

declare global {
  /** The running game, for console tinkering, the browser tests and the reel recorder. Set once boot() has started the game. */
  interface Window { kirbyMelee: Game }
}

async function boot() {
  startTelemetry(); // visitor count now; error reporting once the menu is up (src/telemetry.ts)
  // Saved config tweaks apply on top of the files in config/. ?notweaks skips them for one visit.
  const store = new TweakStore();
  const tweaksOff = new URLSearchParams(location.search).has('notweaks');
  const saved = store.load(); // once: it says what an update of the tweaks had to drop (store.warnings) only the first time
  const tweaks = tweaksOff ? {} : saved;
  const tweaked = Object.keys(tweaks).length;
  if (tweaked && neverStarted()) {
    showFatal('The last time the game tried to start with your saved tweaks, it never got going.', store, { title: 'Start without your tweaks?', reload: 'Try again with them' });
    return;
  }
  const room = takeRoomToReopen(); // (now: how long ago it closed counts, not how long this takes)
  let game: Game, where = 'config';
  try {
    let problems: Problem[] = [];
    const readJson: ReadJson = async (path) => {
      const file = await browserReadJson(path);
      if (path === 'config/ships/index.json' && Array.isArray(file?.ships)) setOwnShips(file.ships);
      return file;
    };
    const config = await loadConfig(tweakedReadJson(readJson, tweaks), (found) => { problems = found; });
    if (problems.length) console.warn(`The config has mistakes the game can be played with:\n${describeProblems(problems)}`); // for whoever is editing the files
    const mine = tweaked ? await fromTweaks(problems, browserReadJson) : [];
    where = 'start';
    if (tweaked) markStarting();
    game = new Game(config, { files: tweaks, tweaked, tweaksOff, saved: Object.keys(saved).length });
    // Saved tweaks that had to be updated for a new config format, and lost something on the way.
    const notes = [...store.warnings];
    // The game can be played with these, but the player may be wondering why a tweak does nothing.
    if (mine.length) notes.push(`Something in your tweaks is not right:\n${describeProblems(mine)}`);
    if (notes.length) game.toast(notes.join('\n'), 15000);
    // Show the menu before building the demo battle behind it (ship models,
    // sky and central-body textures, shaders), which keeps the page busy for a while.
    clearStarting(); // (a tab in the background may wait here for long, and be closed)
    // (A host who reloaded is waited for, whether they look at the page or not.)
    await (room ? Promise.race([afterPaint(), untilHidden()]) : afterPaint());
    if (tweaked && !document.hidden) markStarting(); // (a hidden page plays no frame to take the mark off)
    // Once it runs, errors in frame after frame end the loop for good: the same way out.
    // The player's own tweaks are only to blame if they are in use, and not the host's.
    game.start((err) => showFatal(err, game.tweaks.tweaked && game.config.game === game.ownConfig.game ? store : null, { title: 'The game stopped' }), clearStarting);
  } catch (err) {
    const noWebGL = err instanceof NoWebGLError;
    showFatal(err, tweaked && !noWebGL && !(err instanceof DownloadError) ? store : null); // (those two are no fault of the tweaks)
    reportError(err, { where: noWebGL ? 'webgl' : where, tweaked: tweaked ? 'yes' : 'no' });
    return;
  }
  window.kirbyMelee = game; // handy for console tinkering and automated tests
  void loadErrorReporting();
  // A shared link (?join=CODE) drops straight into that online game.
  const join = invitedTo();
  if (room && (!join || normalizeCode(join) === room.code)) { game.lobby.open(); void game.lobby.host(room); }
  else if (join) game.lobby.open(join);
  else forgetInvite(); // (an empty one)
}

/** `n` out of `max`, as a whole percentage. */
const percent = (n: number, max: number): number => Math.round((100 * n) / max);

/** Resolves once the browser has painted what's on the page now. */
function afterPaint(): Promise<void> {
  // requestAnimationFrame runs just before a paint; a task queued from it runs after.
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

/** Resolves once nobody looks at the page, which then gets no more paints. */
function untilHidden(): Promise<void> {
  return new Promise((resolve) => {
    const look = () => { if (document.hidden) { document.removeEventListener('visibilitychange', look); resolve(); } };
    document.addEventListener('visibilitychange', look);
    look();
  });
}

/** `store`: the tweaks to offer a start without, if they may be to blame. `reload`: what the Reload button says. */
function showFatal(err: unknown, store: TweakStore | null, { title = 'Could not start', reload = 'Reload' } = {}) {
  console.error(asReported(err)); // (Sentry, if it has loaded, keeps what the console says)
  clearStarting(); // the player gets a say now
  // A saved tweak broke the config: offer a way out without opening the console.
  // (An invite in the address stays: it is dropped as soon as it leads nowhere, see forgetInvite.)
  const go = (change: (u: URL) => void) => { const u = new URL(location.href); change(u); location.assign(u.href); };
  renderFatal($('#ui'), {
    title,
    message: String((err as Error)?.message ?? err) + (err instanceof DownloadError ? '\n\nCheck your internet connection, then reload.' : ''),
    store,
    reload,
    onReload: () => location.reload(),
    onNoTweaks: () => go((u) => u.searchParams.set('notweaks', '')),
    onReset: () => { store?.clear(); go((u) => u.searchParams.delete('notweaks')); },
  });
}

/** Reads config files for the editor: later saves, and online matches, wait for a save to finish, so it can't take for ever. */
const savingReadJson = readJsonWithin(20);

export class Game {
  /** Which release this page runs, as the other player of an online game is told. (A field for the tests, which set it.) */
  release: Release = RELEASE;
  config: Config;
  tweaks: TweakInfo;
  ownConfig: GameFiles;
  /** How many tweaked files the rules, ships and teams in use come from (online, the host's). */
  tweaksInUse: number;
  colors: Color[];
  renderer: Renderer;
  keys: Keyboard;
  sound: Sound;
  state: GameState;
  world: World | null;
  controllers: Controller[];
  acc: number;
  /** How far between the world's last two steps the picture shows it: 0 to 1 (Renderer.render). It holds still when the game does. */
  stepShare = 1;
  picks: PlayerPick[];
  /** What the menu was last set to for local play: remembered in this browser, and put back after playing online. */
  localChoices: LocalChoices = loadLocalChoices();
  /** Human or Computer was clicked since the last tick: `menuKeys` checks whether that starts the match, once it has read the keys pressed before the click. */
  pilotClicked = false;
  /** The ship each player gets next if they picked Random, drawn ahead so that it can be built ahead too. */
  drawn: string[];
  mode: Mode;
  /** How many hazards the arena has (picked on the menu, remembered in this browser; online, both players share one). */
  hazardLevel: HazardLevel = loadHazardLevel();
  teamMatch: TeamMatch | null;
  teamSeed?: number;
  /** The gauntlet being flown, or whose result is on screen. */
  gauntlet: GauntletRun | null = null;
  /** When it began: which run it is in the list of best runs. */
  private gauntletStart = 0;
  /** This browser's best runs, best first. */
  bestRuns: RunRecord[] = loadBestRuns();
  /** The highlighted choice between two fights of a gauntlet. */
  gauntletChoice = 0;
  overlay: Overlay;
  /** The How to play screen is up, in place of the menu (`overlay` is still 'menu'). */
  howToPlay = false;
  /** Point out the How to play button: on a browser's first visit, until it is pressed. */
  newHere = firstVisit();
  /** The host / join dialog. */
  lobby: OnlineLobby;
  /** The connection to the other browser, while playing online. */
  online: OnlineSession | null = null;
  /** Seconds for which Esc still does nothing in the online dialog, after it came up unasked (keepRoom), nor any key for `parted`. The dialog takes no focus then either. */
  dialogGrace = 0;
  /** Online, the other side is gone (`reason`) but the fight, or its result, stays on screen until the player moves on. */
  parted: { reason: string } & Leaving | null = null;
  /** Online, while the match stands still: Esc has opened the box to leave from. */
  waitMenu = false;
  /** The page's own title, while the tab says something else (notify). */
  ownTitle: string | null = null;
  /** The highlighted pause-menu button: 0 Resume, 1 Quit to menu (or Leave online game). */
  pauseChoice = 0;
  ui: Ui;
  editor!: ConfigEditor;
  last = 0;
  onStopped?: (err: unknown) => void;
  /** Called once the game runs well enough to be used. */
  onUp?: () => void;
  /** How many frames have been played to their end. */
  played = 0;
  /** Frames that failed since the last steady spell, and the seconds of good ones since the last of them. */
  failedFrames = 0;
  steady = 0;
  /** What went wrong in frames so far, each reported once. */
  reported = new Set<string>();
  /** A frame failed, perhaps in drawing the UI, which React then takes down: draw it again. */
  redraw = false;
  /** A frame failed while the config editor was open: says so, once the player has finished there. */
  stoppedBehindEditor?: () => void;
  manual = false;
  rendering = true;
  betweenTimer = 0;
  /** Each ship's crew when the result came up, boarders still flying home included. The fight goes on behind that screen, so it isn't worked out again. */
  crewLeft: number[] = [];
  /** Who won how many matches since a seat last went from human to computer or back, or someone joined online (a guest who reloads between two matches too). A match someone leaves counts for nobody. */
  tally: Tally = NO_TALLY;
  /** The countdown between duels is stopped (never online, where both sides' run on their own). */
  countdownPaused = false;
  /** What Esc is being held for, and for how many seconds so far. */
  hold: { action: HeldAction; seconds: number } | null = null;
  /** Online, Esc was only tapped between duels: say that it has to be held. */
  leaveHint = false;
  live?: string;
  toastText: string | null = null;
  /** A button on the toast, if it offers one. */
  toastAction: { label: string; run: () => void } | null = null;
  toastTimer?: ReturnType<typeof setTimeout>;
  /** Playing by touch: show the on-screen flight pad and ability buttons (src/touch.ts). */
  touchUi = false;
  /** Say how an iPhone gets the game full screen. */
  homeHint = needsHomeScreen() && !homeHintClosed();
  /** Keeps the screen lit for a host who waits and for spectators, who touch nothing. (Players do.) */
  screenLight = new ScreenLight();
  /** ?fps in the address: show the frame rate (frames drawn in the last half second, per second). */
  fps = { on: new URLSearchParams(location.search).has('fps'), frames: 0, since: 0, text: '' };
  /** How smoothly the match being played draws, reported when it ends (src/telemetry.ts). Null in the menu's demo. */
  matchStats: MatchStats | null = null;
  /** What is being pressed in this world's fight, to watch it again. */
  recording: Recording | null = null;
  /** The result screen's replay, while it is watched or getting ready. The state stays 'over', so online play goes on as on that screen. */
  replay: Replay | null = null;
  /** The world the result screen is about, while a replay's is shown. */
  resultWorld: World | null = null;

  constructor(config: Config, tweaks: TweakInfo = {}) {
    this.config = config;
    this.tweaks = tweaks;
    this.tweaksInUse = countFightFiles(tweaks.files);
    this.ownConfig = { game: config.game, ships: config.ships, teams: config.teams, gauntlet: config.gauntlet, tweaks: this.tweaksInUse }; // put back after playing with the host's tweaks
    this.colors = config.game.render.playerColors;
    this.renderer = new Renderer($('#view'), config.game);
    this.keys = new Keyboard(config.controls, () => this.fighting);
    this.touchUi = watchTouch((on) => { this.touchUi = on; this.render(); });
    watchFullScreen(() => this.render());
    watchLookAway(() => this.lookedAway());
    this.sound = new Sound(config.sound);
    this.state = 'menu'; // 'between': a team battle, between duels
    this.world = null;
    this.controllers = [];
    this.acc = 0;
    // Team battles: each player has their own budget (a handicap when they differ) and a random team.
    this.picks = [0, 1].map((i) => ({ ...this.firstChoice(i), team: [], filter: '' }));
    this.drawn = this.picks.map(() => this.randomShip());
    this.mode = 'duel';
    this.teamMatch = null;
    this.restoreChoices();
    this.overlay = 'menu'; // which overlay is up
    this.lobby = new OnlineLobby(this);
    this.ui = mountUi($('#ui'), this);
    this.setupEditor();
    this.sound.onChange = () => this.render();
    window.addEventListener('pagehide', (e) => {
      if (this.played < 2 && performance.now() - this.last < LEFT_WITHIN_MS) this.isUp(); // (from the second frame on, `frame` knows better)
      this.pageClosing(e.persisted);
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) takeRoomToReopen(); }); // Back to this page: that was no reload
    // Engines and beams start again by themselves on return (a charge or spool-up under way in the menu's demo or online stays silent: only its start sounds).
    document.addEventListener('visibilitychange', () => { if (this.hidden) this.sound.pageHidden(); else this.seen(); this.online?.sightChanged(); });
    this.render();
  }

  /** Redraw the menus, overlays and HUD frame from the game's state (see ui.tsx). */
  render() {
    this.ui.render();
    this.orderShips();
    this.screenLight.keepOn(this.spectating || (this.lobby.role === 'host' && !!this.lobby.pending));
  }

  /** Have the next match's ships built while a menu is up, so that it starts without a wait. */
  orderShips(): void {
    const { shipYard } = this.renderer;
    if (this.state === 'playing' || this.state === 'paused' || this.replay) { shipYard.stop(); return; }
    if (!this.world || this.manual || !this.rendering) return; // (the demo comes first)
    shipYard.order(this.nextShips());
  }

  /** The ships the next match (or the next duel of a team battle) will be between, as far as this browser knows. */
  nextShips(): ShipConfig[] {
    if (this.gauntlet && this.state === 'between') return [this.gauntlet.ship, this.gauntlet.fight.ship];
    if (this.mode === 'gauntlet') return [this.ship(this.upcoming(0))]; // (who comes is drawn as the run starts)
    if (this.state === 'between') return this.teamMatch!.nextDuel().ids.map((id) => this.ship(id));
    if (this.mode === 'team') return this.picks.flatMap((p) => p.team.slice(0, 1).map((id) => this.ship(id)));
    // Online the host draws for Random, so nobody else knows what it will be.
    const known = this.picks.map((p, i) => (p.ship !== RANDOM_SHIP || !this.online || this.online.me === 0 ? this.upcoming(i) : null));
    return known.filter((id) => id !== null).map((id) => this.ship(id));
  }

  /** Run, starting with the menu's demo. `onStopped`: frames kept failing, the last with this error, and no more will come. */
  start(onStopped: (err: unknown) => void, onUp?: () => void) {
    this.onStopped = onStopped;
    this.onUp = onUp;
    this.startDemo();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- menu

  setMode(mode: unknown, { fromNet = false } = {}): void {
    if (!isMode(mode) || (mode === 'gauntlet' && this.online)) return;
    if (this.spectating && !fromNet) return; // only the players choose the mode
    if (mode !== this.mode) {
      this.mode = mode;
      for (const p of this.picks) p.ready = false;
      if (!fromNet) this.online?.settingChanged('mode');
      this.rememberChoices();
    }
    this.render();
  }

  /** The key that switches between duel, team battle and gauntlet: none if a player flies with it, as their key does something else here. */
  get modeKey(): string | undefined { return this.unlessFlown(this.config.controls.mode); }

  /** The modes there are to pick from here. */
  get modes(): readonly Mode[] { return this.online ? MODES.filter((m) => m !== 'gauntlet') : MODES; }

  /** The key that starts the result screen's replay: none if a player flies with it, as they may still be pressing it when the fight ends, or if tweaks from before it came gave it another use. */
  get replayKey(): string | undefined {
    const { replay, pause, mute, mode } = this.config.controls;
    return [pause, mute, mode].includes(replay) ? undefined : this.unlessFlown(replay);
  }

  private unlessFlown(key: string | undefined): string | undefined {
    return this.config.controls.players.some((keys) => boundKeys(keys).some(([, flown]) => flown === key)) ? undefined : key;
  }

  closeHomeHint(): void {
    this.homeHint = false;
    saveHomeHintClosed();
    this.render();
  }

  /** Pick the hazard level: here, or from the other player online (which isn't saved as this browser's own choice). */
  setHazardLevel(level: unknown, { fromNet = false } = {}): void {
    if (!isHazardLevel(level)) return;
    if (this.spectating && !fromNet) return; // only the players choose
    if (level !== this.hazardLevel) {
      this.hazardLevel = level;
      for (const p of this.picks) p.ready = false;
      if (!fromNet) saveHazardLevel(level);
      if (!fromNet) this.online?.settingChanged('hazards');
    }
    this.render();
  }

  /** Player i's column as it is before anyone has chosen anything. */
  firstChoice(i: number): PlayerChoice {
    const { ships } = this.config;
    return { ship: (ships[i] ?? ships[0]).id, human: i === 0, skill: 'normal', budget: this.withinBudgets(this.config.teams.defaultBudget), sort: 'score' };
  }

  /** As everywhere else, the least wins if tweaks put it above the most. */
  withinBudgets(budget: number): number {
    const { minBudget, maxBudget } = this.config.teams;
    return Math.max(minBudget, Math.min(maxBudget, budget));
  }

  /** The menu was changed here: remember it for the next visit, unless it is for playing online. */
  rememberChoices(): void {
    if (this.online) return;
    // A budget left at the default isn't a choice: it follows the default if that is tweaked.
    this.localChoices = { mode: this.mode, players: this.picks.map(({ ship, human, skill, budget, sort }, i) => ({ ship, human, skill, sort, ...(budget !== this.firstChoice(i).budget ? { budget } : {}) })) };
    // With the player's tweaks off for this visit, a ship of theirs may be missing from the menu: that is no reason to forget it.
    if (!(this.tweaks.tweaksOff && this.tweaks.saved)) saveLocalChoices(this.localChoices);
  }

  /** Put the menu back to what it was last set to for local play. What was never chosen, or isn't in this config, is as on a first visit. */
  restoreChoices(): void {
    const { mode, players } = this.localChoices, { ships, teams } = this.config;
    this.mode = mode ?? 'duel';
    this.picks.forEach((pick, i) => {
      const first = this.firstChoice(i), { ship = first.ship, human = first.human, skill = first.skill, sort = first.sort, budget: chosen = first.budget } = players[i] ?? {};
      const budget = this.withinBudgets(chosen);
      const redraw = budget !== pick.budget || !pick.team.length || !teamFits(pick.team, budget, ships, teams);
      Object.assign(pick, { ship: ship === RANDOM_SHIP || this.shipById(ship) ? ship : first.ship, human, skill, budget, sort, filter: '' });
      if (redraw) this.rollTeam(pick);
    });
  }

  // ---------------------------------------------------------------- picker actions (mouse, keys or the network)

  /** A player clicked a ship in the duel picker. (Their own again too: online by touch, that is how to take a ready back.) */
  choose(i: number, id: string): void {
    if (this.online && i !== this.online.me) return; // the other player picks their own ship
    this.picks[i].ship = id;
    this.pickChanged(this.picks[i]);
  }

  /** Human or Computer was clicked. As with the key, if everyone else is ready a switch to Computer starts the match, on the next tick. */
  setHuman(i: number, human: boolean): void {
    if (human === this.picks[i].human) return;
    this.picks[i].human = human;
    this.pilotClicked = true;
    this.pickChanged(this.picks[i]);
  }

  /** Easy, Normal or Hard was clicked, for a player the computer flies. */
  setSkill(i: number, skill: unknown): void {
    if (this.online || !isSkill(skill) || skill === this.picks[i].skill) return;
    this.picks[i].skill = skill;
    this.pickChanged(this.picks[i]);
  }

  /** Sort player i's ship list. Neither this nor the filter changes the pick, so a player who is ready still is. */
  setSort(i: number, sort: unknown): void {
    if (!isShipSort(sort) || sort === this.picks[i].sort) return;
    this.picks[i].sort = sort;
    this.rememberChoices();
    this.render();
  }

  /** Show only the ships that match `filter` in player i's list. */
  setFilter(i: number, filter: string): void {
    this.picks[i].filter = filter;
    this.render();
  }

  /** Enter in the filter box: pick the first ship listed, and list them all again. */
  chooseFiltered(i: number): void {
    const pick = this.picks[i], first = this.duelChoices(pick)[0];
    if (!isFilter(pick.filter) || first === undefined) return;
    pick.filter = '';
    this.choose(i, first);
    this.render(); // (`choose` does nothing in an online opponent's column)
  }

  stepBudget(i: number, dir: number): void {
    if (this.online && i !== this.online.me) return;
    if (this.changeBudget(this.picks[i], dir)) this.pickChanged(this.picks[i]);
  }

  reroll(i: number): void {
    if (this.online && i !== this.online.me) return;
    this.rollTeam(this.picks[i]);
    this.pickChanged(this.picks[i]);
  }

  /** Draw a new random team that fits this player's budget. */
  rollTeam(pick: PlayerPick): void {
    pick.team = drawTeam(this.config.ships, pick.budget, this.config.teams);
  }

  /** Whether there was room for a step: at the limit nothing changes. */
  changeBudget(pick: PlayerPick, dir: number): boolean {
    const b = this.withinBudgets(pick.budget + dir * this.config.teams.budgetStep);
    if (b === pick.budget) return false;
    pick.budget = b;
    this.rollTeam(pick);
    return true;
  }

  /** A player changed their pick in the menu: they are no longer ready, and the other side hears about it online. */
  pickChanged(pick: PlayerPick): void {
    pick.ready = false;
    this.online?.sendPick();
    this.rememberChoices();
    this.render();
  }

  /** Each player drives their own column of the picker with their own flight keys. */
  menuKeys() {
    const { controls } = this.config;
    let changed = this.pilotClicked;
    this.pilotClicked = false;
    this.picks.forEach((pick, i) => {
      if (this.mode === 'gauntlet' && i) return; // one player's
      // Online, this browser drives only its own column, with either set of keys.
      if (this.online) { if (i === this.online.me) changed = this.online.menuKeys(pick) || changed; return; }
      const k = controls.players[i];
      changed = this.pickKeys(pick, k) || changed;
      if (this.mode !== 'gauntlet' && this.keys.consume(k.secondary)) { pick.human = !pick.human; pick.ready = false; changed = true; }
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; this.keys.ignoreUntilReleased(k.primary); changed = true; }
    });
    if (changed) { this.rememberChoices(); this.render(); }
    if (this.mode === 'gauntlet') { if (changed) this.startGauntletIfReady(); return; }
    if (this.online) { if (changed) { this.online.sendPick(); this.online.maybeStart(); } return; }
    // Start once every human is ready (computer players are always ready), and at least one human pressed ready.
    const humans = this.picks.filter((p) => p.human);
    if (changed && humans.length && humans.every((p) => p.ready)) this.startMatch();
  }

  private startGauntletIfReady(): void { if (this.picks[0].ready) this.startMatch(); }

  /** The keys that change a pick, in any mode, locally and online. Returns whether they changed anything. */
  pickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    return this.mode === 'team' ? this.teamPickKeys(pick, k) : this.duelPickKeys(pick, k);
  }

  /** Duel picker keys: thrust / left go up the list as it is shown, down / right go down it. */
  duelPickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    let changed = false;
    const move = (dir: 1 | -1) => {
      const ship = stepPick(this.duelChoices(pick), pick.ship, dir);
      if (ship === pick.ship) return;
      pick.ship = ship;
      pick.ready = false;
      changed = true;
    };
    if (this.keys.consumeRepeating(k.thrust) || this.keys.consumeRepeating(k.left)) move(-1);
    if (this.keys.consumeRepeating(k.down) || this.keys.consumeRepeating(k.right)) move(1);
    return changed;
  }

  /** Team mode picker keys: thrust / down change the budget, left / right draw a new team. */
  teamPickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    let changed = false;
    const budget = (d: number) => { if (this.changeBudget(pick, d)) { pick.ready = false; changed = true; } };
    if (this.keys.consumeRepeating(k.thrust)) budget(1);
    if (this.keys.consumeRepeating(k.down)) budget(-1);
    if (this.keys.consume(k.left) || this.keys.consume(k.right)) { this.rollTeam(pick); pick.ready = false; changed = true; }
    return changed;
  }

  showMenu() {
    if (this.state !== 'menu') for (const p of this.picks) p.filter = ''; // back from a fight: every ship is listed again
    this.endTracking('quit');
    this.parted = null;
    this.waitMenu = false;
    if (!this.online) this.useGameConfig(this.ownConfig); // tweaks that finished loading during a match (applyTweaks)
    this.teamMatch = this.gauntlet = null;
    // Online, only this player goes back to the picker: the other may be ready already, and still is.
    this.picks.forEach((p, i) => { if (!this.online || i === this.online.me) p.ready = false; });
    if (this.online) this.online.lock = null;
    this.setOverlay('menu');
    this.startDemo();
    this.online?.sendPick(); // last: it tells spectators which screen the host is on
  }

  setOverlay(name: Overlay): void {
    this.overlay = name;
    if (name !== 'menu') this.howToPlay = false; // (the host's new tweaks, or the other player leaving, close it under no one who reads it)
    $('#tweaks').hidden = name !== 'tweaks'; // the config editor is drawn by editor.ts, not ui.tsx
    this.render();
  }

  /** Open the How to play screen from the menu, or go back. Online no match starts under someone reading it: they are not ready until they say so again. */
  showHowToPlay(on: boolean): void {
    if (on && this.overlay !== 'menu') return;
    this.howToPlay = on;
    if (on) {
      this.newHere = false;
      const mine = this.online && this.picks[this.online.me]; // (a spectator has none)
      if (mine?.ready) { mine.ready = false; this.online!.sendPick(); }
    }
    this.render();
  }

  // ---------------------------------------------------------------- config tweaks

  setupEditor() {
    this.editor = new ConfigEditor({
      root: $('#tweaks'),
      readJson: savingReadJson,
      ships: this.config.ships,
      apply: (files) => this.applyTweaks(files),
      // The 'online' overlay: hosting or joining, perhaps with a connection on its way.
      mayReload: () => !this.online && this.state === 'menu' && this.overlay !== 'online',
      onClose: () => { if (this.stoppedBehindEditor) this.stoppedBehindEditor(); else this.showMenu(); },
      onFailed: (reason) => this.saveFailed(reason),
      onSettled: () => { this.online?.maybeStart(); this.render(); },
    });
  }

  /** The editor could not save or apply its tweaks. If it has closed, the game says so, and the host is not ready: it expected the new rules. */
  saveFailed(reason: string): void {
    if (this.overlay === 'tweaks') return;
    if (this.online?.me === 0) { this.picks[0].ready = false; this.online.sendPick(); }
    this.toast(`Your tweaks were not applied. ${reason}`, 15000);
  }

  /**
   * Switch the game rules and ships (online guests play with the host's tweaks).
   * The renderer is rebuilt because arena, central body and backdrop come from the game config; it keeps the GPU context.
   */
  useGameConfig({ game, ships, teams, gauntlet = this.config.gauntlet, tweaks = 0 }: GameFiles): void {
    if (game === this.config.game && ships === this.config.ships && teams === this.config.teams && gauntlet === this.config.gauntlet) return;
    this.config = { ...this.config, game, ships, teams, gauntlet };
    this.tweaksInUse = tweaks;
    this.colors = game.render.playerColors;
    this.renderer = new Renderer(this.renderer.canvas, game, this.renderer.handOver());
    this.world = null;
    this.recording = this.replay = this.resultWorld = null;
    this.teamMatch = this.gauntlet = null; // its ships may not exist in this config
    for (const p of this.picks) {
      if (p.ship !== RANDOM_SHIP && !this.shipById(p.ship)) p.ship = ships[0].id;
      // Teams are drawn from these ships under these budget rules, so draw again if they no longer fit.
      const budget = this.withinBudgets(p.budget);
      if (budget !== p.budget || !p.team || !teamFits(p.team, budget, ships, teams)) { p.budget = budget; this.rollTeam(p); }
    }
    this.render();
  }

  /** The config editor. Online only the host has it (in the picker), and saving there applies the tweaks without reloading. */
  openEditor() {
    if (this.online && this.online.me !== 0) return;
    this.editor.live = !!this.online;
    // Online, no match starts while the host edits, or until what it saved applies (OnlineSession.maybeStart). Its "ready" is off until it's back in the picker.
    if (this.online) { this.picks[0].ready = false; this.online.sendPick(); }
    this.setOverlay('tweaks');
    this.editor.open();
  }

  /**
   * Play with newly saved tweaks without reloading (that would drop an online game, or a match started
   * since they were saved); an online host sends them to the guest and spectators. Returns what happened, for the editor to say.
   * They take time to load, and the host may have closed the editor or left the game meanwhile: then
   * a match it plays on its own, or a game it joined as a guest, goes on as it is, and they apply after it.
   */
  async applyTweaks(files: TweakFiles): Promise<string> {
    const loaded = await loadConfig(tweakedReadJson(savingReadJson, files));
    const n = Object.keys(files).length;
    this.tweaks = { ...this.tweaks, files, tweaked: n, tweaksOff: false, saved: n };
    this.ownConfig = { game: loaded.game, ships: loaded.ships, teams: loaded.teams, gauntlet: loaded.gauntlet, tweaks: countFightFiles(files) };
    const hosting = this.online?.me === 0;
    if (hosting || (!this.online && this.state === 'menu')) {
      this.useGameConfig(this.ownConfig);
      if (this.overlay !== 'tweaks') this.startDemo(); // the editor has closed: the menu shows a demo again
    }
    this.editor.ships = loaded.ships;
    // Keys, sounds and connection settings are set up once, as the page loads.
    const later = (['controls', 'sound', 'net'] as const).some((k) => JSON.stringify(loaded[k]) !== JSON.stringify(this.config[k]));
    if (later && this.overlay !== 'tweaks') this.toast('Your changes to controls, sound or online play take effect when you next load the page.'); // the editor is not there to say it
    this.online?.configChanged();
    return (hosting ? 'Sent to your opponent and anyone watching.' : 'They apply from the next match.')
      + (later ? ' Changes to controls, sound or online play take effect when you next load the page.' : '');
  }

  // ---------------------------------------------------------------- matches

  /** A ship id that is known to exist (picked from this config's own list). */
  ship(id: string): ShipConfig {
    const cfg = this.shipById(id);
    if (!cfg) throw new Error(`no ship "${id}"`);
    return cfg;
  }

  shipById(id: string): ShipConfig | undefined { return this.config.ships.find((s) => s.id === id); }

  /** The choices in a player's duel list, top to bottom, as they sorted and filtered it. */
  duelChoices(pick: PlayerPick): string[] { return listShips(this.config.ships, pick); }

  randomShip(): string {
    const ships = this.config.ships;
    return ships[Math.floor(Math.random() * ships.length)].id;
  }

  /** The ship player `i` will fly in the next duel. */
  upcoming(i: number): string {
    const { ship } = this.picks[i];
    if (ship !== RANDOM_SHIP) return ship;
    // (Changed tweaks may have taken away the ship that was drawn.)
    if (!this.shipById(this.drawn[i])) this.drawn[i] = this.randomShip();
    return this.drawn[i];
  }

  /** The duel picks as real ship ids, for a match that starts now: Random draws a ship anew for each match. */
  resolveShips(): string[] {
    const ids = this.picks.map((_, i) => this.upcoming(i));
    this.drawn = this.picks.map(() => this.randomShip());
    return ids;
  }

  newWorld(shipCfgs: ShipConfig[], humans: boolean[], seed?: number, start: { crew?: (number | null)[]; energy?: (number | null)[]; skills?: Skill[]; hazards?: HazardLevel } = {}): void {
    this.renderer.reset();
    const setup: FightSetup = {
      game: this.config.game, ships: shipCfgs, humans, skills: start.skills,
      options: { crew: start.crew, energy: start.energy, hazardLevel: start.hazards ?? this.hazardLevel, maxBodies: this.online ? MAX_BODIES : undefined },
    };
    const world = new World(setup.game, setup.ships, { ...setup.options, seed });
    this.world = world;
    this.recording = new Recording(setup, world);
    this.replay = this.resultWorld = null;
    this.renderer.setTheme(world.theme);
    const crewStart = world.ships.map((s) => percent(s.crew, s.cfg.crew));
    world.onEvent = (ev, w) => {
      if (ev.type === 'over' && this.state !== 'playing') return; // the menu's demo counts for nothing
      if (ev.type === 'over') this.duelOver(w, crewStart);
      this.sound.onEvent(ev, w);
    };
    this.controllers = world.ships.map((s, i): Controller => (humans[i] ? { human: i } : { ai: new AIPilot(world, s, start.skills?.[i]) }));
    this.renderer.ownShips = new Set(this.playersHere().map((i) => world.ships[i].id));
    this.sound.newFight(this.renderer.ownShips);
    this.acc = 0;
    this.renderer.updateCamera(world, 0, true);
  }

  /** AI vs AI battle playing behind the menu. */
  startDemo() {
    const start = () => {
      this.state = 'menu';
      this.newWorld([this.ship(this.randomShip()), this.ship(this.randomShip())], [false, false]);
      this.orderShips();
    };
    // Online it leaves a game whose rules ask for too much, and that starts a demo of its own.
    if (this.online) this.online.playable(start);
    else start();
  }

  /** Start a match from the menu picks, or from explicit ship ids (e.g. for replays: same seed, same fight). */
  startMatch({ ships, teams, humans, skills, seed }: { ships?: string[]; teams?: string[][]; humans?: boolean[]; skills?: Skill[]; seed?: number } = {}): void {
    // Online, Fight / Rematch / Enter means "I'm ready"; the host starts once both are.
    if (this.online && !ships && !teams) {
      // From the result screen it is for the same match again. If the other player has changed something, go and see.
      if (this.state === 'over' && !this.online.watching && !this.online.sameAgain) this.showMenu();
      else this.online.setReady();
      return;
    }
    if (!this.online) this.useGameConfig(this.ownConfig); // tweaks that finished loading during the last match (applyTweaks)
    if (ships) { this.mode = 'duel'; ships.forEach((id, i) => Object.assign(this.picks[i], { ship: id, human: humans?.[i] ?? false, skill: skills?.[i] ?? 'normal' })); }
    if (teams) { this.mode = 'team'; teams.forEach((t, i) => Object.assign(this.picks[i], { team: t.slice(), human: humans?.[i] ?? false, skill: skills?.[i] ?? 'normal' })); }
    for (const p of this.picks) p.ready = false;
    this.teamMatch = this.gauntlet = null;
    if (this.mode === 'gauntlet') { this.startGauntlet(seed); return; }
    this.tally = forSeats(this.tally, [this.picks[0].human, this.picks[1].human]);
    this.trackMatch();
    if (this.mode === 'team') {
      this.teamMatch = new TeamMatch(this.picks.map((p) => p.team), this.config.teams);
      this.teamSeed = seed;
      this.startDuel();
      return;
    }
    this.newWorld(this.resolveShips().map((id) => this.ship(id)), this.picks.map((p) => p.human), seed, { skills: this.picks.map((p) => p.skill) });
    this.beginPlaying();
  }

  /** For reports: whether the rules, ships or teams played with are tweaked. */
  get fightTweaked(): 'yes' | 'no' { return this.tweaksInUse ? 'yes' : 'no'; }

  /** A match starts (here or online): count it, and start measuring how smoothly it draws. */
  trackMatch(): void {
    if (this.matchStats) reportMatch(this.matchStats, 'quit');
    const humans = this.mode === 'gauntlet' ? 1 : this.picks.filter((p) => p.human).length;
    const who = this.online ? (this.online.watching ? 'watching' : 'online') : ['ai-vs-ai', 'vs-ai', 'two-players'][humans];
    const quality = this.renderer.lowPower ? 'low' : 'high';
    countEvent(`match/${this.mode}/${who}`);
    this.matchStats = new MatchStats({
      mode: this.mode,
      players: who,
      quality,
      tweaked: this.fightTweaked,
      ...(this.mode === 'duel' ? { ships: this.picks.map((p) => reportedShip(p.ship)).join(' vs ') } : {}),
    }, who === 'online' ? new NetStats() : undefined);
  }

  /** A duel was fought to the end: report its ships, crew and winner. Online only the host reports, so a duel counts once. */
  duelOver(world: World, crewStart: number[]): void {
    if (this.online && this.online.me !== 0) return;
    const { crew } = TeamMatch.resultOf(world); // crew back aboard from drones counts
    reportDuel({
      ships: world.ships.map((s) => reportedShip(s.cfg.id)),
      crewStart,
      crewEnd: world.ships.map((s, i) => percent(crew[i], s.cfg.crew)),
      winner: world.winner ?? -1,
      seconds: world.time,
      // Who flew each ship: wins by a person against the computer say little about balance on their own.
      pilots: this.online ? ['human', 'human'] : this.controllers.map((c) => ('ai' in c ? (c.ai.skill === 'normal' ? 'ai' : `ai-${c.ai.skill}`) : 'human')),
      info: { ...this.matchStats?.info ?? { mode: this.mode, tweaked: this.fightTweaked }, ...(this.gauntlet ? this.runInfo(this.gauntlet) : {}) },
    });
  }

  /** What sets a fight of the gauntlet apart from a duel between the same ships. (Upgrades of a player's own go unnamed.) */
  private runInfo({ fight, upgrades }: GauntletRun): Record<string, string> {
    return { gauntlet_fight: String(fight.number), upgrades: this.fightTweaked === 'yes' ? String(upgrades.length) : upgrades.map((u) => u.id).join(' ') };
  }

  /** The match being measured is over: send its numbers. */
  endTracking(how: 'finished' | 'quit'): void {
    if (this.matchStats) reportMatch(this.matchStats, how);
    this.matchStats = null;
  }

  beginPlaying() {
    this.state = 'playing';
    this.setOverlay(null);
    this.keys.clearPressed();
  }

  /** The next duel of a team battle: the two teams' current ships, with whatever crew they carry. */
  startDuel() {
    const tm = this.teamMatch!;
    const { ids, crew, energy } = tm.nextDuel();
    const n = tm.duels.length;
    // A replayed battle (fixed seed) replays every duel the same way.
    const seed = this.teamSeed == null ? undefined : (this.teamSeed + n * 7919) >>> 0;
    this.newWorld(ids.map((id) => this.ship(id)), this.picks.map((p) => p.human), seed, { crew, energy, skills: this.picks.map((p) => p.skill) });
    this.beginPlaying();
  }

  /** A duel of a team battle ended: record it and show the standings, or the final result. */
  endDuel(result: DuelResult): void {
    const tm = this.teamMatch!;
    tm.record(result);
    if (tm.over) { this.showResult(); return; }
    this.state = 'between'; // (at once: if a frame fails after this, the next must not record the duel again)
    this.betweenTimer = this.config.teams.intermissionSeconds;
    this.countdownPaused = false;
    this.leaveHint = false;
    if (this.online) this.online.next = null;
    this.setOverlay('between');
    this.sound.result(resultCue(null, [], true));
  }

  // ---------------------------------------------------------------- gauntlet

  /** One run of the gauntlet, with player 1's ship. The same seed brings the same opponents and offers. */
  private startGauntlet(seed = Math.floor(Math.random() * 2 ** 32)): void {
    const [ship] = this.resolveShips();
    this.trackMatch();
    this.gauntletStart = Date.now();
    this.gauntlet = new GauntletRun(this.ship(ship), this.config.ships, this.config.gauntlet, seed);
    this.startGauntletFight(this.gauntlet);
  }

  private startGauntletFight(run: GauntletRun): void {
    const { ship, seed, skill, hazards } = run.fight;
    this.newWorld([run.ship, ship], [true, false], seed, { crew: [run.crew, null], skills: ['normal', skill], hazards });
    this.beginPlaying();
  }

  /** A fight of the gauntlet ended: offer something for a win, or show how the run went. */
  endGauntletFight(run: GauntletRun, { crew }: DuelResult): void {
    run.record(crew[0]);
    this.saveRun(run); // after every win, or closing the page would lose it
    if (run.over) { countEvent(`gauntlet/won-${run.won}`); this.showResult(); return; }
    this.state = 'between';
    this.gauntletChoice = 0;
    this.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, under the thumbs that were flying
    this.setOverlay('gauntlet');
    this.sound.result(resultCue(null, [], true));
  }

  /** Are runs kept in the list of best runs? Not with tweaked rules or ships: they could be made as easy as you like. */
  get keepsRuns(): boolean { return this.fightTweaked === 'no'; }

  private saveRun({ base, points, won, length }: GauntletRun): void {
    if (won && this.keepsRuns) this.bestRuns = saveBestRun({ at: this.gauntletStart, ship: base.id, points, won, of: length }, this.bestRuns);
  }

  /** Where the run on screen stands in the list of best runs: 0 is the best, -1 not in it. */
  get runRank(): number { return this.bestRuns.findIndex((r) => r.at === this.gauntletStart); }

  /** Take what a win offered, and on to the next fight. (With nothing left to take, that fight failed to start: try again.) */
  chooseOffer(index: number): void {
    const run = this.gauntlet;
    if (this.state !== 'between' || !run || (run.offers.length && !run.take(index))) return;
    this.startGauntletFight(run);
  }

  /** A choice was clicked or tapped: not one meant for the controls that were there a moment ago. */
  offerPressed(index: number): void { if (this.dialogGrace <= 0) this.chooseOffer(index); }

  /** The player is choosing between two fights of a gauntlet, for as long as they like: the last fight stands still behind it. */
  private get choosing(): boolean { return !!this.gauntlet && this.state === 'between'; }

  /** The highlight moves with either player's keys, and Enter takes what is under it. Not the fire keys: the last fight may have ended with one held. */
  gauntletKeys(run: GauntletRun): void {
    const last = Math.max(0, run.offers.length - 1);
    let choice = this.gauntletChoice;
    for (const k of this.config.controls.players) {
      if (this.keys.consume(k.left) || this.keys.consume(k.thrust)) choice = Math.max(0, choice - 1);
      if (this.keys.consume(k.right) || (k.down && this.keys.consume(k.down))) choice = Math.min(last, choice + 1);
    }
    if (choice !== this.gauntletChoice) { this.gauntletChoice = choice; this.render(); }
    if (this.keys.consume('Enter')) this.chooseOffer(choice);
  }

  /** Enter / Next battle, or the intermission running out. */
  nextDuelPressed() {
    if (this.state !== 'between' || this.gauntlet) return;
    if (this.online) { this.online.sendNextReady(); return; }
    this.startDuel();
  }

  /**
   * Which player the touch controls fly: online your own ship (either set of
   * keys does), offline the first human. Null when nobody here is flying.
   */
  touchPlayer(): number | null {
    if (this.state !== 'playing' || this.spectating) return null;
    if (this.online) return 0; // OnlineSession.localInput reads both players' keys
    const c = this.controllers.find((c) => 'human' in c);
    return c && 'human' in c ? c.human : null;
  }

  /**
   * Player i's keys for the next tick, with the touch stick's heading turned
   * into left / right for ship `ship` (see src/touch.ts). `turnsQueued`: online,
   * the input applies a few ticks from now, after turns already sent
   * (left = +1, right = -1 each), so steer from where those leave the ship.
   */
  humanInput(i: number, keys = this.keys.player(i), ship = i, turnsQueued = 0): Input {
    const aim = this.touchAim(i, ship, turnsQueued);
    if (!aim) return keys;
    const turn = steerToward(aim.off, aim.step);
    return { ...keys, left: keys.left || turn.left, right: keys.right || turn.right };
  }

  /**
   * How far ship `ship` is from player i's touch-stick heading (radians,
   * anticlockwise positive), after `turnsQueued` turns still to come, and how
   * far one tick turns it. Null while the stick points nowhere.
   */
  touchAim(i: number, ship = i, turnsQueued = 0): { off: number; step: number } | null {
    const aim = this.keys.touch[i]?.aim, world = this.world, s = world?.ships[ship];
    if (aim == null || !world || !s) return null;
    const step = turnIn(times(s.cfg.turnRate, statMultiplier(s, 'turnMultiplier')), world.dt);
    return { off: headingOff(aim, s.angle, step, turnsQueued), step };
  }

  /** Online, only watching: someone who joined after the other player. */
  get spectating(): boolean { return !!this.online?.watching; }

  /** The player to speak to as "you": the only one flying from this screen. Null if two do, or nobody. */
  get you(): number | null {
    const here = this.playersHere();
    return here.length === 1 ? here[0] : null;
  }

  playerName(p: number): string {
    if (this.you === null) return `Player ${p + 1}`;
    return p === this.you ? 'You' : this.online ? 'Your opponent' : 'The computer';
  }

  togglePause() {
    this.pauseChoice = 0;
    if (this.online) {
      if (this.online.watching) return; // spectators can't pause
      // Both players stop on the same tick: the request goes out with this player's input (see Lockstep).
      const lock = this.online.lock;
      if (this.online.absence || (lock?.paused && this.online.theirAway)) return; // not until they are back
      if (lock && this.state === 'playing') lock.request = lock.paused ? 'resume' : 'pause';
      return;
    }
    if (this.state === 'playing') {
      this.state = 'paused';
      this.renderer.revealCloaked = this.playersShips(); // for the pause screen's first look, before the next frame
      this.holdSound();
      this.setOverlay('pause');
    }
    else if (this.state === 'paused') { this.state = 'playing'; this.holdSound(); this.setOverlay(null); this.last = performance.now(); }
  }

  /** Sounds stop where they are while the fight, or its replay, stands still, and go on with it. */
  holdSound(): void { this.sound.hold(this.state === 'paused' || this.onlinePaused || !!this.replay?.still); }

  /** Whoever plays here can't just now (see watchLookAway): a local match, or a replay, waits until they say to go on. */
  lookedAway(): void {
    if (this.replay) {
      this.replay.held = false; // (letting go of the timeline may go unnoticed)
      if (!this.replay.paused) this.pauseReplay();
      return;
    } // (online too: it is this player's own)
    if (this.online || !this.controllers.some((c) => 'human' in c)) return;
    if (this.state === 'playing') this.togglePause();
    else if (this.state === 'between') { this.countdownPaused = true; this.hold = null; this.render(); }
    else if (this.state !== 'paused') return;
    this.keys.clearPressed(); // an Esc pressed just before must not end the pause
  }

  /** How far Esc has been held towards this, 0 to 1. */
  holdProgress(action: HeldAction): number { return this.hold?.action === action ? rampUp(this.hold.seconds, HOLD_SECONDS) : 0; }

  /** The ids of the ships people fly here (not the computer's): a local pause shows them even when cloaked. */
  playersShips(): ReadonlySet<number> {
    return new Set(this.world?.ships.filter((_, i) => 'human' in (this.controllers[i] ?? {})).map((s) => s.id));
  }

  /** The players flying from this screen: every human offline, only you online, nobody for a spectator or in the menu's demo. */
  playersHere(): number[] {
    return this.controllers.flatMap((c, i) => ('human' in c && (!this.online || (!this.spectating && i === this.online.me)) ? [i] : []));
  }

  /** An online match paused by either player. */
  get onlinePaused(): boolean { return !!this.online?.lock?.paused && this.state === 'playing'; }

  /** A fight, or how it ended, is on screen: it stays there should the other player leave. */
  get showsMatch(): boolean { return this.state === 'playing' || this.state === 'between' || this.state === 'over' || this.state === 'stopped'; }

  /** The page is out of sight: another tab or app is in front, or the phone sleeps. */
  get hidden(): boolean { return document.visibilityState === 'hidden'; }

  /** Something happened that a player looking elsewhere waits for: the tab's title says so until they look, or it is so no more (null). */
  notify(text: string | null): void {
    if (text === null) { this.seen(); return; }
    if (!this.hidden) return;
    this.ownTitle ??= document.title;
    document.title = text;
  }

  /** The player looks at the page again, or has nothing left to look for. */
  seen(): void {
    if (this.ownTitle !== null) document.title = this.ownTitle;
    this.ownTitle = null;
  }

  /** Host: someone has taken the other seat. */
  opponentJoined(): void {
    this.notify('Opponent joined!');
    this.sound.joined();
  }

  /** A fight is on, and nobody has paused it. */
  get fighting(): boolean { return this.state === 'playing' && !this.onlinePaused; }

  /** End the match early and go back to the picker (online: leave the game). */
  quitMatch() {
    if (this.online) this.leaveOnline();
    else this.showMenu();
  }

  /** Go on: end the pause, or close the box that Esc opened while waiting. */
  resume(): void {
    if (this.waitMenu) this.toggleWaitMenu();
    else this.togglePause();
  }

  /** Esc, or the touch pause button, in a fight: pause it or go on, or while it stands still for want of the other player, the box to leave from. */
  pauseOrWait(): void {
    if (this.netWaiting() && !this.onlinePaused) this.toggleWaitMenu();
    else if (this.state === 'playing' || this.state === 'paused') this.togglePause();
  }

  /** Online, the match stands still, not paused: Esc opens a box to leave from, or closes it. */
  toggleWaitMenu(): void {
    this.waitMenu = !this.waitMenu;
    this.pauseChoice = 0;
    this.render();
  }

  /** Either player moves the pause menu's highlight (or that of the box while waiting) with their up / down keys; Enter presses it. */
  pauseKeys() {
    let choice = this.pauseChoice;
    for (const k of this.config.controls.players) {
      if (this.keys.consume(k.thrust)) choice = 0;
      if (k.down && this.keys.consume(k.down)) choice = 1;
    }
    if (this.keys.consume('Enter')) {
      if (choice === 0) this.resume();
      else this.quitMatch();
      return;
    }
    if (choice !== this.pauseChoice) { this.pauseChoice = choice; this.render(); }
  }

  showResult() {
    this.endTracking('finished');
    this.crewLeft = this.world ? TeamMatch.resultOf(this.world).crew : [];
    const winner = this.gauntlet ? (this.gauntlet.cleared ? 0 : 1) : (this.teamMatch ?? this.world)?.winner ?? null;
    if (winner !== null && !this.gauntlet) this.tally = withResult(this.tally, winner);
    this.state = 'over';
    this.setOverlay('over');
    this.sound.result(resultCue(winner, this.playersHere()));
  }

  // ---------------------------------------------------------------- replay

  /** The result screen can show the fight again. */
  get canReplay(): boolean { return this.state === 'over' && !!this.recording?.complete; }

  /** Watch the end of the fight again. It starts within a few frames (playReplay). */
  watchReplay(): void {
    if (!this.canReplay || this.replay) return; // (it may be getting ready)
    countEvent('replay');
    const { match } = this.config.game;
    this.replay = new Replay(this.recording!, match.replaySeconds + match.endDelay);
  }

  /** Go to another moment of the fight, from 0 (its start) to 1 (its end). Within a few frames too, if it hasn't been played that far. */
  seekReplay(position: number): void {
    if (!this.replay) return;
    this.replay.seek(position);
    this.render();
  }

  /** The replay's timeline was taken hold of, or let go. */
  holdReplay(held: boolean): void {
    if (!this.replay) return;
    this.replay.held = held;
    this.holdSound();
    if (!held && !this.replay.jumped) this.waitAtEnd();
  }

  /** Sent to the very end, a replay stops there: the result screen would take the timeline away from whoever is using it. */
  waitAtEnd(): void {
    if (this.replay?.over && !this.replay.paused) this.pauseReplay();
  }

  /** Back to the result screen, as it was. */
  endReplay(): void {
    const result = this.resultWorld;
    this.replay = this.resultWorld = null;
    if (result) this.switchWorld(result);
    this.setOverlay('over');
  }

  /** Show another world of the same match. */
  switchWorld(world: World): void {
    this.world = world;
    this.acc = 0;
    this.renderer.reset();
    this.renderer.updateCamera(world, 0, true);
    this.sound.newFight(this.renderer.ownShips); // (the same ids: it is the same fight)
  }

  pauseReplay(): void {
    if (!this.replay) return;
    this.replay.paused = !this.replay.paused;
    this.holdSound();
    this.render();
  }

  slowReplay(): void {
    if (!this.replay) return;
    this.replay.slow = !this.replay.slow;
    this.render();
  }

  /** `dt` seconds of the replay. */
  playReplay(replay: Replay, dt: number): void {
    const { world } = replay;
    if (replay.jumped) {
      replay.catchUp(REPLAY_CATCH_UP_MS);
      if (!replay.ready) return; // the screen stays as it is until then (see `show`)
      if (this.world !== world) {
        world.onEvent = (ev, w) => { if (ev.type !== 'over') this.sound.onEvent(ev, w); };
        this.resultWorld = this.world;
        this.switchWorld(world);
        this.setOverlay('replay');
      } else this.sound.newFight(this.renderer.ownShips);
      this.renderer.cut(world, replay.rockOrigins);
      replay.land(this.rendering ? (dt) => this.renderer.runOn(world, dt) : undefined);
      this.acc = 0;
      this.renderer.updateCamera(world, 0, true);
      if (!replay.held) this.waitAtEnd();
      return;
    }
    if (replay.still) return;
    for (this.acc += dt; this.acc >= world.dt && !replay.over; this.acc -= world.dt) replay.advance();
    if (replay.over) this.endReplay();
  }

  // ---------------------------------------------------------------- HUD

  updateHud() {
    if (this.fps.on) { const el = document.getElementById('fps'); if (el) el.textContent = this.fps.text; }
    if (!this.world || this.state === 'menu') return;
    this.updateTouchControls(); // (first: it measures the page, which is slow after a change to it)
    this.updateAbilityLabels();
    this.world.ships.forEach((s, i) => {
      const p = document.querySelector(`#hud .p${i}`);
      if (!p) return;
      const part = (sel: string) => p.querySelector<HTMLElement>(sel)!; // drawn by ui.tsx's HUD frame
      part('.crew .fill').style.width = `${(100 * s.crew) / s.cfg.crew}%`;
      part('.crew .label').textContent = `Crew ${s.crew}`;
      part('.energy .fill').style.width = `${(100 * s.energy) / s.cfg.energy.max}%`;
      part('.energy .label').textContent = `Energy ${Math.floor(s.energy)}`;
      p.classList.toggle('dead', !s.alive);
    });
    const timeline = this.replay && document.querySelector<HTMLInputElement>('#replay-timeline');
    if (timeline) {
      const { position, length } = this.replay!;
      timeline.value = String(Math.round(position * Number(timeline.max)));
      const at = clock(position * length);
      document.getElementById('replay-time')!.textContent = at;
      timeline.ariaValueText = `${at} of ${clock(length)}`;
    }
  }

  /** Dim the HUD's label of each ability there isn't the energy for (AbilityLabel in ui.tsx). */
  updateAbilityLabels() {
    const world = this.world;
    if (!world) return;
    for (const label of document.querySelectorAll<HTMLElement>('#hud .ability')) {
      const s = world.ships[Number(label.dataset.player)];
      if (s) label.toggleAttribute('data-no-energy', !isPowered(world, s, label.dataset.slot as Slot));
    }
  }

  /** Dim each on-screen ability button there isn't the energy for, and hide the resting stick from over a ship (see touch-ui.tsx). */
  updateTouchControls() {
    const world = this.world, s = world?.ships[this.playersHere()[0]];
    if (!world || !s) return;
    const rest = document.getElementById('touch-rest');
    if (rest) {
      const box = rest.getBoundingClientRect();
      // (Your own cloaked ship counts, anyone else's would be given away.)
      rest.toggleAttribute('data-over-ship', this.renderer.shipSpots(world, new Set([s.id])).some((spot) => circleMeetsBox(spot, box)));
    }
    for (const slot of ['primary', 'secondary'] as const) {
      document.getElementById(`touch-${slot}`)?.setAttribute('aria-disabled', String(!isPowered(world, s, slot)));
    }
  }

  // ---------------------------------------------------------------- loop

  frame(now: number): void {
    if (this.played && now - this.last < UP_WITHIN_MS) this.isUp();
    if (this.matchStats && this.fighting) this.matchStats.frame(now - this.last);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const f = this.fps;
    if (f.on) f.frames++;
    if (f.on && now - f.since >= 500) {
      f.text = `${Math.round((f.frames * 1000) / (now - f.since))} fps`;
      f.frames = 0;
      f.since = now;
    }
    try {
      if (this.redraw) { this.render(); this.redraw = false; }
      if (!this.manual) this.tick(dt);
      this.played++;
      this.steady += dt;
      if (this.steady >= STEADY_SECONDS) this.failedFrames = 0;
    } catch (err) {
      if (!this.goesOn(err)) return;
    }
    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * A frame failed with this error. One can go wrong without harm to the next, so the game goes on, but not with
   * an online match: its step may be half done, and the two sides no longer in step. False if too many
   * have failed, so that the game has stopped.
   */
  goesOn(err: unknown): boolean {
    this.failedFrames++;
    this.steady = 0;
    this.redraw = true;
    this.keys.clearPressed(); // a key whose action fails doesn't get to do it again
    if (this.online && this.state !== 'menu') {
      try {
        this.online.playable(() => { throw err; }); // reports it, and leaves with a message
        return true;
      } catch (leaving) { err = leaving; }
    }
    const what = String(err), stopped = this.failedFrames >= MOST_FAILED_FRAMES;
    if (!this.reported.has(what) && (stopped || this.reported.size < MOST_REPORTED)) {
      this.reported.add(what);
      globalThis.reportError(err); // to the browser, as if nobody had caught it
    }
    if (!stopped) return true;
    this.sound.reset();
    const stop = () => { this.online?.close(); this.onStopped?.(err); };
    if (this.editor.isOpen) this.stoppedBehindEditor = stop; // there may be unsaved edits in it
    else stop();
    return false;
  }

  /** The game can be used now. */
  isUp(): void {
    this.onUp?.();
    this.onUp = undefined;
  }

  /**
   * Stop the real-time loop; the caller drives time with tick(dt). Used to
   * record replays at a steady frame rate however slow the machine is.
   */
  setManual(on = true) { this.manual = on; this.isUp(); }

  /** Skip drawing (tests that only check game state run much faster without it). */
  setRendering(on = true) { this.rendering = on; }

  /** The pause key was pressed, or Esc: the buttons say "(Esc)" whatever the pause key is. */
  pausePressed(): boolean {
    return this.keys.consume(this.config.controls.pause) || this.keys.consume('Escape');
  }

  /**
   * Esc, once it has been held long enough, does what it is held for. Between duels that is leaving the battle, even if
   * the next one started meanwhile (online the other player may start it). Let go sooner it was a tap: between duels
   * that pauses the countdown or lets it go on, and in a match that stands still it opens the box to leave from.
   */
  holdEsc(dt: number): void {
    if (!this.hold) return;
    const { action } = this.hold;
    if (action === 'stopWaiting' && !this.online?.mayStopWaiting) { this.hold = null; return; } // the opponent is back, or given up on
    const keys = [this.config.controls.pause, 'Escape'];
    if (keys.some((k) => this.keys.isDown(k))) {
      this.hold.seconds += dt;
      if (this.holdProgress(action) < 1) return;
      this.hold = null;
      if (action === 'stopWaiting') this.online!.stopWaiting();
      else if (this.state === 'between' || this.state === 'playing') this.quitMatch();
      return;
    }
    this.hold = null;
    if (this.gauntlet) return; // no countdown to stop
    if (!keys.some((k) => k !== undefined && this.keys.released.has(k))) return; // cut short, not let go
    if (action === 'stopWaiting') {
      if (this.state !== 'between') this.pauseOrWait();
      return;
    }
    if (this.state !== 'between') return;
    if (this.online) this.leaveHint = true;
    else this.countdownPaused = !this.countdownPaused;
  }

  /** The countdown between two duels. */
  countDown(dt: number): void {
    if (!this.online && (this.countdownPaused || this.hold)) return; // no duel starts by itself under a held Esc
    this.betweenTimer -= dt;
    if (this.betweenTimer <= 0 && !this.online?.next?.me) this.nextDuelPressed();
  }

  tick(dt: number): void {
    // The config editor owns the keyboard (it closes itself on Esc).
    if (this.editor.isOpen) {
      if (this.pausePressed()) this.editor.close();
      this.keys.clearPressed();
    }
    if (this.overlay === 'online') {
      // The host / join dialog owns the keyboard: Esc closes it, the mute key still mutes,
      // nothing else reaches the picker. (Of what is typed in the room-code field, only Esc gets here.)
      this.dialogGrace -= dt;
      if (this.pausePressed() && this.dialogGrace <= 0) this.leaveOnline();
      if (this.keys.consume(this.config.controls.mute)) this.sound.muteKey();
      this.keys.clearPressed();
    }
    if (this.howToPlay) {
      // Nor does anything here reach the picker behind it: Esc and Enter go back, and the mute key still mutes.
      if (this.pausePressed() || this.keys.consume('Enter')) this.showHowToPlay(false);
      if (this.keys.consume(this.config.controls.mute)) this.sound.muteKey();
      this.keys.clearPressed();
    }
    // Before the keys of controls.json, which may be the same: the replay's buttons name these.
    if (this.replay) {
      const shown = this.overlay === 'replay'; // (not still getting ready)
      if (this.keys.consume('Space') && shown) this.pauseReplay();
      if (this.keys.consume('KeyH') && shown) this.slowReplay();
      this.keys.consume('Enter'); // not a rematch, from here
    }
    if (this.parted && !this.replay) this.partedKeys(dt); // (in a replay, Esc goes back to the result first)
    if (this.waitMenu && (this.onlinePaused || !this.netWaiting())) { this.waitMenu = false; this.render(); }
    if (this.pausePressed()) {
      if (this.online?.mayStopWaiting) this.hold = { action: 'stopWaiting', seconds: 0 };
      else if (this.state === 'playing' || this.state === 'paused') this.pauseOrWait();
      else if (this.replay) this.endReplay();
      else if (this.state === 'over') this.showMenu();
      else if (this.state === 'between') this.hold = { action: 'leave', seconds: 0 };
    }
    if (this.state === 'paused' || this.onlinePaused || this.waitMenu) this.pauseKeys();
    if (this.gauntlet && this.choosing) { this.dialogGrace -= dt; this.gauntletKeys(this.gauntlet); }
    if (this.keys.consume('Enter')) {
      if (this.state === 'menu' || this.state === 'over') this.startMatch();
      else if (this.state === 'between') this.nextDuelPressed();
    }
    if (this.keys.consume(this.modeKey) && this.state === 'menu') this.setMode(this.modes[(this.modes.indexOf(this.mode) + 1) % this.modes.length]);
    if (this.canReplay && !this.replay && this.keys.consume(this.replayKey)) this.watchReplay();
    this.holdEsc(dt);
    if (this.state === 'between' && !this.parted && !this.gauntlet) this.countDown(dt);
    const muteKey = this.config.controls.mute;
    if (muteKey && this.keys.consume(muteKey)) this.sound.muteKey();
    if (this.state === 'menu') this.menuKeys();
    this.keys.clearPressed();

    if (this.replay?.slow) dt *= SLOW_MOTION;
    const running = !this.replay?.still && !this.choosing && (this.state === 'playing' || this.state === 'menu' || this.state === 'over' || this.state === 'between');
    const lock = this.online?.lock;
    // The match is over here, but the other side may have lost our last keys and still be
    // playing towards the end: keep sending them until it says it has them.
    if (lock && this.state === 'over') lock.flush();
    if (lock && this.state === 'playing') {
      this.online!.step(lock, dt);
    } else if (this.replay) {
      this.playReplay(this.replay, dt);
    } else if (running && this.world) {
      const world = this.world;
      const play = () => {
        this.acc += dt;
        let steps = 0;
        while (this.acc >= world.dt && steps++ < 30) {
          // After an online duel ends the ships just drift; nobody steers them any more.
          const inputs = this.online && this.state !== 'menu' ? [] : this.controllers.map((c) => ('ai' in c ? c.ai.update() : this.humanInput(c.human)));
          if (this.state === 'playing') this.recording?.addInputs(inputs);
          world.step(inputs);
          this.acc -= world.dt;
          this.online?.work.check();
        }
        if (steps >= 30) this.acc = 0;
      };
      if (this.online) this.online.playable(() => this.online!.work.run(play));
      else play();
      if (this.world.over && this.state === 'playing') {
        if (this.gauntlet) this.endGauntletFight(this.gauntlet, TeamMatch.resultOf(this.world));
        else if (this.teamMatch) this.endDuel(TeamMatch.resultOf(this.world));
        else this.showResult();
      }
      if (this.world.over && this.state === 'menu') this.startDemo();
    }

    if (this.online) this.online.playable(() => this.show(dt, running));
    else this.show(dt, running);
  }

  /** Draw the world, play its sounds and bring the HUD up to date. `running`: time passes in this state. */
  show(dt: number, running: boolean): void {
    if (this.replay?.jumped && this.overlay === 'replay') return; // it is between two moments: keep the picture of the last
    // A paused picture holds still, the camera too (and a shake would go on where it stands, never dying away),
    // so the ships stay where the pause screen leaves them clear. One waiting for an opponent gone quiet
    // moves only as far as the match does.
    const standstill = this.onlinePaused || this.netWaiting();
    const passed = !running || this.onlinePaused ? 0 : standstill ? this.online!.played : dt;
    if (!passed) this.renderer.shake = 0;
    this.renderer.revealCloaked = this.state === 'paused' ? this.playersShips() : NO_SHIPS;
    this.renderer.steered = this.state === 'playing' || this.state === 'paused' ? this.renderer.ownShips : NO_SHIPS;
    // What is left over of a step says how far between the last two to draw. (Online, waiting for keys can leave more.)
    if (passed && this.world) this.stepShare = rampUp(this.acc, this.world.dt);
    if (this.rendering) this.renderer.render(this.world, passed, dt, this.stepShare);
    this.sound.setAmbient(this.state === 'menu');
    this.holdSound();
    if (this.onlinePaused) { /* the sound is held */ }
    else if (standstill || this.choosing) this.sound.reset();
    else if (running) {
      const v = this.renderer.view;
      this.sound.update(this.world, v && { x: v.x, width: v.h * (this.renderer.aspect ?? 16 / 9) });
    }
    this.updateHud();
    // Redraw the UI when something that changes on its own does: the countdown between duels and Esc held there, the one for a silent opponent, the online status line. And once an online pause's first picture is drawn, whose ships the pause screen leaves clear.
    const live = [this.onlinePaused, this.state === 'between' && [Math.ceil(this.betweenTimer), this.online?.absence && this.online.givesUpIn, this.countdownPaused, this.leaveHint, this.holdProgress('leave'), this.holdProgress('stopWaiting')], this.online && netInfoText(this.online), this.netWaiting() && [this.online!.givesUpIn, this.online!.longStalled, this.holdProgress('stopWaiting')]].join('|');
    if (live !== this.live) { this.live = live; this.render(); }
  }

  /** Online, the other browser has gone quiet for a while mid-match. */
  netWaiting() {
    return !!this.online && this.state === 'playing' && this.online.waitShown > 0;
  }

  // ---------------------------------------------------------------- online (see online.ts)

  /** Both browsers are connected (OnlineLobby, or a test's fake link): start the session. `me` is 0 host, 1 guest, 2 spectator. */
  connectOnline(link: Channel, me: number, code: string): void {
    // (A host whose last guest left has a session waiting for this one, with the spectators.)
    if (!this.online?.waiting || this.online.link !== link) this.online = new OnlineSession(this, link, me, code);
    if (this.mode === 'gauntlet') this.mode = 'duel'; // (the menu's own mode is back on leaving: restoreChoices)
    const session = this.online;
    const reading = this.state === 'over' && !!this.parted;
    if (reading) this.parted = null;
    session.begin();
    if (session.gone) return; // they have left already
    // A host still reading the last result goes on with that: it says that someone is in the picker.
    if (reading) { session.sendPick(); this.render(); }
    else this.showMenu();
  }

  /**
   * Host: the other player has gone (`reason`). `room` is the session for the next one, who can join with the
   * same code. Wait for them in the online dialog, or `stay` with the fight or result on screen until the host moves on.
   */
  keepRoom(room: OnlineSession, reason: string, broker: BrokerState, stay: boolean): void {
    this.online = room;
    this.notify(null);
    this.hazardLevel = loadHazardLevel(); // as on leaving
    for (const p of this.picks) p.ready = false;
    this.lobby.reopen(room.link as NetLink, room.code, reason, broker);
    if (stay) {
      this.stayBehind(reason);
      room.syncView();
      return;
    }
    // The dialog comes up unasked: a key meant for the match or the result screen must not press Cancel.
    this.dialogGrace = DIALOG_GRACE_SECONDS;
    this.waitForNext();
  }

  /** Host: to the online dialog, to wait for another player. */
  waitForNext(): void {
    const room = this.online;
    this.world = null;
    this.showMenu(); // on the spectators' screens too
    if (room && this.online === room) this.setOverlay('online'); // (else the demo behind the menu could not be played, and we left)
  }

  /** The other side is gone (`reason`) while a fight or its result is on screen: leave it there, the fight at a standstill. */
  stayBehind(reason: string, may: Leaving = {}): void {
    this.endTracking('quit');
    this.notify(null);
    if (!may.keepInvite) forgetInvite();
    this.parted = { reason, keepInvite: may.keepInvite, ...may };
    this.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, as above
    this.hold = null;
    this.waitMenu = false;
    if (this.state === 'playing') {
      this.state = 'stopped';
      this.sound.reset();
      this.holdSound(); // (paused no more: at once, as a page out of sight plays no frames, and may have someone's arrival to sound)
      this.setOverlay('stopped');
    } else this.render();
  }

  /** Host, still looking at the last match: nobody can join any more. Tell the spectators, and say so. */
  roomLost(why: string): void {
    this.online?.close();
    if (this.parted) this.parted.reason += ` ${why}`;
    this.render();
  }

  /** The other side is gone: Enter goes on (for a host whose room is open, to wait for someone else), Esc to the menu. */
  partedKeys(dt: number): void {
    this.dialogGrace -= dt;
    const esc = this.pausePressed(), enter = this.keys.consume('Enter');
    if (this.dialogGrace > 0) return;
    if (enter && this.online?.waiting) this.waitForNext();
    else if (enter && this.parted?.rejoin) this.rejoinParted();
    else if (enter || esc) this.leaveParted();
  }

  /** Leave online play; from what was left on screen when the other side went, the invite stays if it still leads there. */
  leaveParted(): void { this.leaveOnline({ keepInvite: this.parted?.keepInvite }); }

  /** From what was left on screen: wait for the host, who has to reload, and join them again. */
  rejoinParted(): void {
    const { reason, keepInvite, rejoin } = this.parted!;
    this.leaveOnline({ reason, keepInvite, rejoin });
  }

  /** Close the connection and go back to local play. `reason` is shown if the other side caused it. `keepInvite`: the game goes on, and the link we came by still leads there. */
  leaveOnline({ reason, quiet, reload, keepInvite, reopen, rejoin }: { reason?: string; quiet?: boolean } & Leaving = {}): void {
    this.lobby.cancel();
    this.notify(null);
    if (!keepInvite) forgetInvite();
    const o = this.online;
    this.online = null;
    o?.close();
    if (o) this.tally = NO_TALLY; // it was against them
    this.hazardLevel = loadHazardLevel(); // the other player's pick was only for playing together
    if (!quiet) this.world = null; // what is left of the match may be broken, and showMenu starts a demo
    // A guest who played with the host's config goes back to their own.
    if (this.config.game !== this.ownConfig.game) { this.useGameConfig(this.ownConfig); if (quiet) this.startDemo(); }
    if (quiet) { this.render(); return; }
    this.restoreChoices(); // so was what the menu was set to
    this.showMenu();
    if (reason && reopen) { this.lobby.askReload(reopen, reason); return; }
    if (reason && rejoin) { this.lobby.waitForHost(rejoin, reason); return; }
    // A reason that asks for a reload (two versions of the game) offers one, and stays up long enough to read and press.
    if (reason) this.toast(reason, reload ? 30000 : 6000, reload ? { label: 'Reload', run: () => location.reload() } : null);
  }

  /**
   * The tab is closing or going to another page: say goodbye now, as the other side can't tell that from a
   * bad connection. A page the browser keeps (`kept`), to show again on Back, leaves the online game properly.
   * A guest in the middle of a match may only be reloading: the host is told so, and the invite leads back to it.
   */
  pageClosing(kept: boolean): void {
    const room = this.parted?.reopen ?? this.lobby.roomToReopen ?? this.lobby.again;
    if (room) saveRoomToReopen(room);
    if (!this.online) return;
    if (this.online.me === 1 && this.online.inMatch) {
      this.online.close(true);
      if (kept) this.leaveOnline({ keepInvite: true });
      return;
    }
    if (kept) this.leaveParted(); // (with the invite, if it still leads to a room we lost touch with)
    else this.online.close();
  }

  toast(text: string, ms = 6000, action: Game['toastAction'] = null): void {
    this.toastText = text;
    this.toastAction = action;
    this.render();
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastText = null; this.toastAction = null; this.render(); }, ms);
  }
}

boot();
