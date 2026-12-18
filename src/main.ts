// Browser entry point: loads config, runs the menu, matches, HUD and game loop.

import { loadConfig, browserReadJson } from './config.ts';
import { TweakStore, tweakedReadJson, checkTweakFiles } from './tweaks.ts';
import { CONFIG_VERSION, migrateTweaks } from './migrations.ts';
import { ConfigEditor } from './editor.ts';
import { World } from './sim.ts';
import { AIPilot } from './ai.ts';
import { Renderer } from './render.ts';
import { Keyboard } from './input.ts';
import { Sound } from './audio.ts';
import { NetLink, Lockstep, PROTOCOL_VERSION, hashText } from './net.ts';
import { drawTeam, TeamMatch, checkTeam, checkDuelResult, teamFits } from './teams.ts';
import { mountUi, renderFatal, netInfoText, RANDOM_SHIP } from './ui.tsx';
import type { Ui } from './ui.tsx';
import type { DuelResult } from './teams.ts';
import type { NetMessage } from './net.ts';
import type { Color, Config, Input, PlayerKeys, ShipConfig, TweakFiles } from './types.ts';

/** The one element matching `sel`; the page always has it (index.html). */
function $<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`index.html has no ${sel}`);
  return el;
}
const DEFAULT_COLORS: Color[] = ['#4fd1ff', '#ff7a59'];

export type GameState = 'menu' | 'playing' | 'paused' | 'between' | 'over';
export type Overlay = 'menu' | 'pause' | 'over' | 'between' | 'online' | 'tweaks' | null;
export type Mode = 'duel' | 'team';

/** One player's column of the menu. */
export interface PlayerPick {
  ship: string;          // a ship id, or RANDOM_SHIP
  human: boolean;
  budget: number;
  team: string[];
  ready?: boolean;
}

/** The host / join dialog. */
export interface OnlineUi { code: string | null; link: string; joinCode: string; status: string; error: boolean }

/** A live connection to the other browser. */
export interface Online {
  link: NetLink;
  me: number;              // 0 = host (left column), 1 = guest
  code: string;
  lock: Lockstep | null;   // the running match, if any
  rtt: number | null;
  heard: number;           // performance.now() of the last message
  stalled: number;         // seconds spent waiting on the other side mid-match
  configHash: string;
  hostTweaks?: number;
  start?: { seed: number; delayTicks: number };
  next?: { me: boolean; them: boolean } | null;
  duelSent?: boolean;
}

/** What the host sends to start a match (checked by the guest in checkStart). */
interface StartInfo { seed: number; mode: Mode; ships: string[]; teams: string[][] | null; delayTicks: number }

/** Saved config tweaks in use this visit. */
export interface TweakInfo { files?: TweakFiles; tweaked?: number; tweaksOff?: boolean; saved?: number }

type Controller = { human: number } | { ai: AIPilot };
type GameFiles = Pick<Config, 'game' | 'ships' | 'teams'>;

declare global {
  /** The running game, for console tinkering, the browser tests and the reel recorder. Set once boot() has started the game. */
  interface Window { kirbyMelee: Game }
}

async function boot() {
  // Saved config tweaks apply on top of the files in config/. ?notweaks skips them for one visit.
  const store = new TweakStore();
  const tweaksOff = new URLSearchParams(location.search).has('notweaks');
  const tweaks = tweaksOff ? {} : store.load();
  let config: Config;
  try {
    config = await loadConfig(tweakedReadJson(browserReadJson, tweaks));
  } catch (err) {
    showFatal(err, Object.keys(tweaks).length ? store : null);
    return;
  }
  const game = new Game(config, { files: tweaks, tweaked: Object.keys(tweaks).length, tweaksOff, saved: Object.keys(store.load()).length });
  // Saved tweaks that had to be updated for a new config format, and lost something on the way.
  if (!tweaksOff && store.warnings.length) game.toast(store.warnings.join(' '), 15000);
  // Show the menu before building the demo battle behind it (ship models,
  // sky and planet textures, shaders), which keeps the page busy for a while.
  await afterPaint();
  game.start();
  window.kirbyMelee = game; // handy for console tinkering and automated tests
  // A shared link (?join=CODE) drops straight into that online game.
  const join = new URLSearchParams(location.search).get('join');
  if (join) game.openOnline(join);
}

/** Resolves once the browser has painted what's on the page now. */
function afterPaint(): Promise<void> {
  // requestAnimationFrame runs just before a paint; a task queued from it runs after.
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

function showFatal(err: unknown, store: TweakStore | null) {
  console.error(err);
  // A saved tweak broke the config: offer a way out without opening the console.
  const go = (change: (u: URL) => void) => { const u = new URL(location.href); change(u); u.searchParams.delete('join'); location.assign(u.href); };
  renderFatal($('#ui'), {
    message: String((err as Error)?.message ?? err),
    store,
    onNoTweaks: () => go((u) => u.searchParams.set('notweaks', '')),
    onReset: () => { store?.clear(); go((u) => u.searchParams.delete('notweaks')); },
  });
}

export class Game {
  config: Config;
  tweaks: TweakInfo;
  ownConfig: GameFiles;
  colors: Color[];
  renderer: Renderer;
  keys: Keyboard;
  sound: Sound;
  state: GameState;
  world: World | null;
  controllers: Controller[];
  acc: number;
  picks: PlayerPick[];
  mode: Mode;
  teamMatch: TeamMatch | null;
  teamSeed?: number;
  overlay: Overlay;
  onlineUi: OnlineUi;
  online: Online | null = null;
  pendingLink: NetLink | null = null;
  /** The highlighted pause-menu button: 0 Resume, 1 Quit to menu (or Leave online game). */
  pauseChoice = 0;
  ui: Ui;
  editor!: ConfigEditor;
  last = 0;
  manual = false;
  rendering = true;
  betweenTimer = 0;
  live?: string;
  pingTimer?: ReturnType<typeof setInterval>;
  toastText: string | null = null;
  toastTimer?: ReturnType<typeof setTimeout>;

  constructor(config: Config, tweaks: TweakInfo = {}) {
    this.config = config;
    this.tweaks = tweaks;
    this.ownConfig = { game: config.game, ships: config.ships, teams: config.teams }; // put back after playing with the host's tweaks
    this.colors = config.game.render?.playerColors ?? DEFAULT_COLORS;
    this.renderer = new Renderer($('#view'), config.game);
    this.keys = new Keyboard(config.controls);
    this.sound = new Sound(config.sound);
    this.state = 'menu'; // 'between': a team battle, between duels
    this.world = null;
    this.controllers = [];
    this.acc = 0;
    // Team battles: each player has their own budget (a handicap when they differ) and a random team.
    const budget = config.teams.defaultBudget;
    this.picks = [
      { ship: config.ships[0].id, human: true, budget, team: [] },
      { ship: (config.ships[1] ?? config.ships[0]).id, human: false, budget, team: [] },
    ];
    this.mode = 'duel';
    this.teamMatch = null;
    for (const p of this.picks) this.rollTeam(p);
    this.overlay = 'menu'; // which overlay is up
    this.onlineUi = { code: null, link: '', joinCode: '', status: '', error: false }; // the host / join dialog
    this.ui = mountUi($('#ui'), this);
    this.setupEditor();
    this.sound.onChange = () => this.render();
    this.render();
  }

  /** Redraw the menus, overlays and HUD frame from the game's state (see ui.tsx). */
  render() { this.ui.render(); }

  start() {
    this.startDemo();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- menu

  // ---------------------------------------------------------------- team setup

  setMode(mode: unknown, { fromNet = false } = {}): void {
    if (mode !== 'duel' && mode !== 'team') return;
    if (mode !== this.mode) {
      this.mode = mode;
      for (const p of this.picks) p.ready = false;
      if (this.online && !fromNet) { this.online.link.send({ type: 'mode', mode }); this.sendPick(); }
    }
    this.render();
  }

  // ---------------------------------------------------------------- picker actions (mouse, keys or the network)

  /** A player clicked a ship in the duel picker. */
  choose(i: number, id: string): void {
    if (this.online && i !== this.online.me) return; // the other player picks their own ship
    this.picks[i].ship = id;
    if (this.online) { this.picks[i].ready = false; this.sendPick(); }
    this.render();
  }

  setHuman(i: number, human: boolean): void {
    this.picks[i].human = human;
    this.render();
  }

  stepBudget(i: number, dir: number): void {
    if (this.online && i !== this.online.me) return;
    this.changeBudget(this.picks[i], dir);
    this.pickChanged(this.picks[i]);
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

  changeBudget(pick: PlayerPick, dir: number): void {
    const t = this.config.teams;
    const b = Math.max(t.minBudget, Math.min(t.maxBudget, pick.budget + dir * t.budgetStep));
    if (b === pick.budget) return;
    pick.budget = b;
    this.rollTeam(pick);
  }

  /** A player changed their pick in the menu: they are no longer ready, and the other side hears about it online. */
  pickChanged(pick: PlayerPick): void {
    pick.ready = false;
    if (this.online) this.sendPick();
    this.render();
  }

  /** Each player drives their own column of the picker with their own flight keys. */
  menuKeys() {
    const { controls } = this.config;
    let changed = false;
    this.picks.forEach((pick, i) => {
      // Online, this browser drives only its own column, with either set of keys.
      if (this.online) { if (i === this.online.me) changed = this.onlineMenuKeys(pick) || changed; return; }
      const k = controls.players[i];
      if (this.mode === 'team') changed = this.teamPickKeys(pick, k) || changed;
      else {
        const ids = this.duelChoices(), idx = ids.indexOf(pick.ship);
        const move = (d: number) => { pick.ship = ids[(idx + d + ids.length) % ids.length]; pick.ready = false; changed = true; };
        if (this.keys.consumeRepeating(k.thrust) || this.keys.consumeRepeating(k.left)) move(-1);
        if (this.keys.consumeRepeating(k.down) || this.keys.consumeRepeating(k.right)) move(1);
      }
      if (this.keys.consume(k.secondary)) { pick.human = !pick.human; pick.ready = false; changed = true; }
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
    });
    if (changed) this.render();
    if (this.online) { if (changed) this.sendPick(); return; }
    // Start once every human is ready (computer players are always ready), and at least one human pressed ready.
    const humans = this.picks.filter((p) => p.human);
    if (changed && humans.length && humans.every((p) => p.ready)) this.startMatch();
  }

  /** Team mode picker keys: thrust / down change the budget, left / right draw a new team. */
  teamPickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    let changed = false;
    const budget = (d: number) => { this.changeBudget(pick, d); pick.ready = false; changed = true; };
    if (this.keys.consumeRepeating(k.thrust)) budget(1);
    if (this.keys.consumeRepeating(k.down)) budget(-1);
    if (this.keys.consume(k.left) || this.keys.consume(k.right)) { this.rollTeam(pick); pick.ready = false; changed = true; }
    return changed;
  }

  showMenu() {
    this.teamMatch = null;
    for (const p of this.picks) p.ready = false;
    if (this.online) { this.online.lock = null; this.sendPick(); }
    this.setOverlay('menu');
    this.startDemo();
  }

  setOverlay(name: Overlay): void {
    this.overlay = name;
    $('#tweaks').hidden = name !== 'tweaks'; // the config editor is drawn by editor.ts, not ui.tsx
    this.render();
  }

  // ---------------------------------------------------------------- config tweaks

  setupEditor() {
    this.editor = new ConfigEditor({ root: $('#tweaks'), readJson: browserReadJson, ships: this.config.ships, onClose: () => this.showMenu() });
  }

  /**
   * Switch the game rules and ships (online guests play with the host's tweaks).
   * The renderer is rebuilt on a fresh canvas because arena, planet and backdrop come from the game config.
   */
  useGameConfig({ game, ships, teams }: GameFiles): void {
    if (game === this.config.game && ships === this.config.ships && teams === this.config.teams) return;
    this.config = { ...this.config, game, ships, teams };
    this.colors = game.render?.playerColors ?? DEFAULT_COLORS;
    this.renderer.dispose();
    const old = $<HTMLCanvasElement>('#view');
    const canvas = old.cloneNode(false) as HTMLCanvasElement;
    old.replaceWith(canvas);
    this.renderer = new Renderer(canvas, game);
    this.world = null;
    this.teamMatch = null; // its ships may not exist in this config
    for (const p of this.picks) {
      if (p.ship !== RANDOM_SHIP && !this.shipById(p.ship)) p.ship = ships[0].id;
      // Teams are drawn from these ships under these budget rules, so draw again if they no longer fit.
      const budget = Math.max(teams.minBudget, Math.min(teams.maxBudget, p.budget));
      if (budget !== p.budget || !p.team?.every((id) => this.shipById(id))) { p.budget = budget; this.rollTeam(p); }
    }
    this.render();
  }

  openEditor() {
    this.setOverlay('tweaks');
    this.editor.open();
  }

  // ---------------------------------------------------------------- matches

  /** A ship id that is known to exist (picked from this config's own list). */
  ship(id: string): ShipConfig {
    const cfg = this.shipById(id);
    if (!cfg) throw new Error(`no ship "${id}"`);
    return cfg;
  }

  shipById(id: string): ShipConfig | undefined { return this.config.ships.find((s) => s.id === id); }

  /** The duel picker's choices, top to bottom: Random, then every ship. */
  duelChoices(): string[] { return [RANDOM_SHIP, ...this.config.ships.map((s) => s.id)]; }

  /** A duel pick as a real ship id: Random draws a ship anew each time it is asked. */
  resolveShip(id: string): string {
    if (id !== RANDOM_SHIP) return id;
    const ships = this.config.ships;
    return ships[Math.floor(Math.random() * ships.length)].id;
  }

  newWorld(shipCfgs: ShipConfig[], humans: boolean[], seed?: number, start: { crew?: (number | null)[]; energy?: (number | null)[] } = {}): void {
    this.renderer.reset();
    const world = new World(this.config.game, shipCfgs, { seed, crew: start.crew, energy: start.energy });
    this.world = world;
    this.renderer.setTheme(world.theme);
    this.sound.reset();
    world.onEvent = (ev, w) => {
      if (ev.type === 'over' && this.state !== 'playing') return; // no fanfare for the menu demo
      this.sound.onEvent(ev, w);
    };
    this.controllers = world.ships.map((s, i): Controller => (humans[i] ? { human: i } : { ai: new AIPilot(world, s) }));
    this.acc = 0;
    this.renderer.updateCamera(world, 0, true);
  }

  /** AI vs AI battle playing behind the menu. */
  startDemo() {
    this.state = 'menu';
    const ships = this.config.ships;
    const pick = () => ships[Math.floor(Math.random() * ships.length)];
    this.newWorld([pick(), pick()], [false, false]);
  }

  /** Start a match from the menu picks, or from explicit ship ids (e.g. for replays: same seed, same fight). */
  startMatch({ ships, teams, humans, seed }: { ships?: string[]; teams?: string[][]; humans?: boolean[]; seed?: number } = {}): void {
    // Online, Fight / Rematch / Enter means "I'm ready"; the host starts once both are.
    if (this.online && !ships && !teams) { this.setOnlineReady(); return; }
    if (ships) { this.mode = 'duel'; ships.forEach((id, i) => Object.assign(this.picks[i], { ship: id, human: humans?.[i] ?? false })); }
    if (teams) { this.mode = 'team'; teams.forEach((t, i) => Object.assign(this.picks[i], { team: t.slice(), human: humans?.[i] ?? false })); }
    for (const p of this.picks) p.ready = false;
    if (this.mode === 'team') {
      this.teamMatch = new TeamMatch(this.picks.map((p) => p.team), this.config.teams);
      this.teamSeed = seed;
      this.startDuel();
      return;
    }
    this.teamMatch = null;
    this.newWorld(this.picks.map((p) => this.ship(this.resolveShip(p.ship))), this.picks.map((p) => p.human), seed);
    this.beginPlaying();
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
    this.newWorld(ids.map((id) => this.ship(id)), this.picks.map((p) => p.human), seed, { crew, energy });
    this.beginPlaying();
  }

  /** A duel of a team battle ended: record it and show the standings, or the final result. */
  endDuel(result: DuelResult): void {
    const tm = this.teamMatch!;
    tm.record(result);
    if (tm.over) { this.showResult(); return; }
    this.state = 'between';
    this.betweenTimer = this.config.teams.intermissionSeconds;
    if (this.online) this.online.next = { me: false, them: this.online.next?.them ?? false };
    this.setOverlay('between');
  }

  /** Enter / Next battle, or the intermission running out. */
  nextDuelPressed() {
    if (this.state !== 'between') return;
    if (this.online) { this.sendNextReady(); return; }
    this.startDuel();
  }

  playerName(p: number): string {
    if (!this.online) return `Player ${p + 1}`;
    return p === this.online.me ? 'You' : 'Your opponent';
  }

  togglePause() {
    this.pauseChoice = 0;
    if (this.online) {
      // Both players stop on the same tick: the request goes out with this player's input (see Lockstep).
      const lock = this.online.lock;
      if (lock && this.state === 'playing') lock.request = lock.paused ? 'resume' : 'pause';
      return;
    }
    if (this.state === 'playing') { this.state = 'paused'; this.setOverlay('pause'); this.sound.reset(); }
    else if (this.state === 'paused') { this.state = 'playing'; this.setOverlay(null); this.last = performance.now(); }
  }

  /** An online match paused by either player. */
  get onlinePaused(): boolean { return !!this.online?.lock?.paused && this.state === 'playing'; }

  /** End the match early and go back to the picker (online: leave the game). */
  quitMatch() {
    if (this.online) this.leaveOnline();
    else this.showMenu();
  }

  /** Either player moves the pause menu's highlight with their up / down keys; Enter presses it. */
  pauseKeys() {
    let choice = this.pauseChoice;
    for (const k of this.config.controls.players) {
      if (this.keys.consume(k.thrust)) choice = 0;
      if (k.down && this.keys.consume(k.down)) choice = 1;
    }
    if (this.keys.consume('Enter')) {
      if (choice === 0) this.togglePause();
      else this.quitMatch();
      return;
    }
    if (choice !== this.pauseChoice) { this.pauseChoice = choice; this.render(); }
  }

  showResult() {
    this.state = 'over';
    this.setOverlay('over');
  }

  // ---------------------------------------------------------------- HUD

  updateHud() {
    if (!this.world || this.state === 'menu') return;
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
  }

  // ---------------------------------------------------------------- loop

  frame(now: number): void {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.manual) this.tick(dt);
    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * Stop the real-time loop; the caller drives time with tick(dt). Used to
   * record replays at a steady frame rate however slow the machine is.
   */
  setManual(on = true) { this.manual = on; }

  /** Skip drawing (tests that only check game state run much faster without it). */
  setRendering(on = true) { this.rendering = on; }

  tick(dt: number): void {
    // The config editor owns the keyboard (it closes itself on Esc).
    if (this.editor.isOpen) {
      if (this.keys.consume(this.config.controls.pause) || this.keys.consume('Escape')) this.editor.close();
      this.keys.clearPressed();
    }
    if (this.overlay === 'online') {
      // The host / join dialog owns the keyboard: Esc closes it, nothing else reaches the picker.
      if (this.keys.consume(this.config.controls.pause)) this.leaveOnline();
      this.keys.clearPressed();
    }
    if (this.keys.consume(this.config.controls.pause)) {
      if (this.state === 'playing' || this.state === 'paused') this.togglePause();
      else if (this.state === 'over') this.showMenu();
      else if (this.state === 'between') this.quitMatch();
    }
    if (this.state === 'paused' || this.onlinePaused) this.pauseKeys();
    if (this.keys.consume('Enter')) {
      if (this.state === 'menu' || this.state === 'over') this.startMatch();
      else if (this.state === 'between') this.nextDuelPressed();
    }
    const modeKey = this.config.controls.mode;
    if (modeKey && this.keys.consume(modeKey) && this.state === 'menu') this.setMode(this.mode === 'team' ? 'duel' : 'team');
    if (this.state === 'between') {
      this.betweenTimer -= dt;
      if (this.betweenTimer <= 0 && !this.online?.next?.me) this.nextDuelPressed();
    }
    const muteKey = this.config.controls.mute;
    if (muteKey && this.keys.consume(muteKey)) this.sound.toggleMute();
    if (this.state === 'menu') this.menuKeys();
    this.keys.clearPressed();

    const running = this.state === 'playing' || this.state === 'menu' || this.state === 'over' || this.state === 'between';
    const lock = this.online?.lock;
    if (lock && this.state === 'playing') {
      this.stepOnline(lock, dt);
    } else if (running && this.world) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= this.world.dt && steps++ < 30) {
        // After an online match ends the ships just drift; nobody steers them any more.
        const inputs = lock ? [] : this.controllers.map((c) => ('ai' in c ? c.ai.update() : this.keys.player(c.human)));
        this.world.step(inputs);
        this.acc -= this.world.dt;
      }
      if (steps >= 30) this.acc = 0;
      if (this.world.over && this.state === 'playing') {
        if (this.teamMatch) this.endDuel(TeamMatch.resultOf(this.world));
        else this.showResult();
      }
      if (this.world.over && this.state === 'menu') this.startDemo();
    }

    if (this.rendering) this.renderer.render(this.world, running ? dt : 0);
    this.sound.setAmbient(this.state === 'menu');
    if (running) {
      const v = this.renderer.view;
      this.sound.update(this.world, v && { x: v.x, width: v.h * (this.renderer.aspect ?? 16 / 9) });
    }
    this.updateHud();
    // Redraw the UI when something that changes on its own does: the countdown between duels, the online status line.
    const live = [this.state === 'between' && Math.ceil(this.betweenTimer), this.online && netInfoText(this.online), this.netWaiting()].join('|');
    if (live !== this.live) { this.live = live; this.render(); }
  }

  /** Online, the other browser has gone quiet for a while mid-match. */
  netWaiting() {
    return !!this.online && this.state === 'playing' && this.online.stalled > this.config.net.waitingNoticeSeconds;
  }

  // ---------------------------------------------------------------- online

  /** Show the host / join dialog (optionally joining a code straight away). */
  openOnline(code?: string): void {
    this.leaveOnline({ quiet: true });
    this.onlineUi = { code: null, link: '', joinCode: code ?? '', status: '', error: false };
    this.setOverlay('online');
    if (code) this.joinOnline(code);
  }

  setJoinCode(code: string): void {
    this.onlineUi.joinCode = code;
    this.render();
  }

  netStatus(text: string, isError = false): void {
    Object.assign(this.onlineUi, { status: text, error: isError });
    this.render();
  }

  async hostOnline() {
    const link = this.newLink();
    this.netStatus('Contacting the matchmaking server...');
    try {
      const code = await link.host(() => this.onlineConnected(link, 0, code));
      if (this.pendingLink !== link) return;
      const url = new URL(location.href);
      url.search = `?join=${code}`;
      url.hash = '';
      Object.assign(this.onlineUi, { code, link: url.href });
      this.netStatus('Waiting for your opponent to join...');
    } catch (err) {
      this.linkFailed(link, err);
    }
  }

  async joinOnline(raw: string): Promise<void> {
    const link = this.newLink();
    this.netStatus('Connecting...');
    try {
      const code = await link.join(raw);
      if (this.pendingLink !== link) return;
      this.onlineConnected(link, 1, code);
    } catch (err) {
      this.linkFailed(link, err);
    }
  }

  newLink() {
    this.pendingLink?.close();
    const link = new NetLink(this.config.net);
    this.pendingLink = link;
    return link;
  }

  linkFailed(link: NetLink, err: unknown): void {
    if (this.pendingLink !== link) return;
    console.error(err);
    link.close();
    this.pendingLink = null;
    const e = err as { type?: string; message?: string } | null;
    const msg = e?.type === 'browser-incompatible' ? 'This browser cannot do peer-to-peer connections.'
      : /Failed to fetch|import/i.test(String(e?.message)) ? 'Could not load the online play library. Are you online?'
        : String(e?.message ?? err);
    this.netStatus(msg, true);
  }

  /** Both browsers are connected: say hello, then go to the shared ship picker. */
  onlineConnected(link: NetLink, me: number, code: string): void {
    this.pendingLink = null;
    const { game, ships, teams } = this.config;
    const online: Online = { link, me, code, lock: null, rtt: null, heard: performance.now(), stalled: 0, configHash: hashText(JSON.stringify({ game, ships, teams })) };
    this.online = online;
    link.onMessage = (msg) => this.onNetMessage(msg);
    link.onClose = () => this.leaveOnline({ reason: 'Your opponent left the game.' });
    link.send({ type: 'hello', v: PROTOCOL_VERSION, config: online.configHash });
    // Host is always player 1 (left column), the guest player 2.
    this.picks.forEach((p) => { p.human = true; p.ready = false; });
    // Both sides start in the host's mode.
    if (me === 0) link.send({ type: 'mode', mode: this.mode });
    this.pingTimer = setInterval(() => {
      if (!this.online) return;
      link.send({ type: 'ping', ts: performance.now() });
      if (performance.now() - this.online.heard > Math.max(5000, this.config.net.connectTimeoutSeconds * 500)) {
        this.leaveOnline({ reason: 'Lost the connection to your opponent.' });
      }
    }, this.config.net.pingSeconds * 1000);
    this.showMenu();
  }

  onNetMessage(msg: NetMessage): void {
    const o = this.online;
    if (!o || !msg || typeof msg !== 'object') return;
    o.heard = performance.now();
    if (o.lock?.receive(msg)) return;
    const them = 1 - o.me;
    switch (msg.type) {
      case 'hello':
        if (msg.v === PROTOCOL_VERSION && msg.config !== o.configHash) {
          // Different config: the host sends its tweaks and the guest plays with them for this session.
          if (o.me === 0) o.link.send({ type: 'tweaks', files: this.tweaks.files ?? {}, configVersion: CONFIG_VERSION, config: o.configHash });
          break;
        }
        if (msg.v !== PROTOCOL_VERSION) {
          this.leaveOnline({ reason: 'You and your opponent are running different versions of the game. Both reload the page and try again.' });
        }
        break;
      case 'tweaks': if (o.me === 1) this.useHostTweaks(msg); break;
      case 'ping': o.link.send({ type: 'pong', ts: msg.ts }); break;
      case 'pong': o.rtt = performance.now() - msg.ts; break;
      case 'pick': {
        const pick = this.picks[them];
        const t = this.config.teams;
        const ship = typeof msg.ship === 'string' && (msg.ship === RANDOM_SHIP || this.shipById(msg.ship)) ? msg.ship : pick.ship;
        const budget = Number.isFinite(msg.budget) ? Math.max(t.minBudget, Math.min(t.maxBudget, Math.round(msg.budget))) : pick.budget;
        const sent = checkTeam(msg.team, (id) => !!this.shipById(id));
        // A team worth more than its budget (or breaking the repeat rules) can only come from a
        // modified game: keep the last team shown and don't let them be ready.
        const fits = !!sent && teamFits(sent, budget, this.config.ships, t);
        const team = fits ? sent : pick.team;
        // If their pick changed after I readied, I haven't seen what I'd be playing against: unready.
        const changed = ship !== pick.ship || budget !== pick.budget || String(team) !== String(pick.team);
        Object.assign(pick, { ship, budget, team, ready: !!msg.ready && (fits || this.mode !== 'team') });
        const mine = this.picks[o.me];
        if (changed && mine.ready) { mine.ready = false; this.sendPick(); }
        this.render();
        this.maybeStartOnline();
        break;
      }
      case 'start': {
        const start = o.me === 1 && this.checkStart(msg);
        if (start) this.beginOnlineMatch(start);
        break;
      }
      case 'mode': if (this.state === 'menu' || this.state === 'over') this.setMode(msg.mode, { fromNet: true }); break;
      // Team battles: the host's word on how each duel ended, so both screens agree.
      case 'duel': {
        if (o.me !== 1 || !this.teamMatch || msg.k !== this.teamMatch.duels.length) break;
        if (!this.world) break;
        const limits = this.world.ships.map((s) => ({ crewMax: s.crewMax, energyMax: s.cfg.energy.max }));
        const result = checkDuelResult(msg, limits);
        if (result) this.onlineDuelOver(result);
        break;
      }
      case 'next':
        o.next = { me: o.next?.me ?? false, them: true };
        this.render();
        this.maybeNextOnlineDuel();
        break;
      case 'bye': this.leaveOnline({ reason: 'Your opponent left the game.' }); break;
      default: break;
    }
  }

  /** Guest: load the game with the host's tweaks (on top of this site's files) and play with that. */
  async useHostTweaks({ files, configVersion, config }: NetMessage): Promise<void> {
    const o = this.online;
    let loaded: Config | undefined;
    try {
      // Treat the host's tweaks like an imported file: checked shape, then loaded through the
      // same type checks as any config (loadConfig). They are only kept in memory, never saved.
      checkTweakFiles(files);
      if (configVersion !== undefined && !Number.isInteger(configVersion)) throw new Error('bad configVersion');
      // A host on an older build may send tweaks in an older format: update them the same way saved ones are.
      const m = migrateTweaks(files, configVersion ?? 1);
      if (m.newer) throw new Error('tweaks from a newer build');
      files = m.files;
      loaded = await loadConfig(tweakedReadJson(browserReadJson, files));
    } catch (err) {
      console.error(err);
    }
    if (this.online !== o) return; // left while loading
    const hash = loaded ? hashText(JSON.stringify({ game: loaded.game, ships: loaded.ships, teams: loaded.teams })) : '';
    if (!loaded || hash !== config) {
      this.leaveOnline({ reason: !loaded ? 'Your opponent\'s config tweaks could not be used, so you left their game.' : 'You and your opponent are running different versions of the game (or of its config files). Both reload the page and try again.' });
      return;
    }
    this.useGameConfig(loaded);
    o!.configHash = hash;
    o!.hostTweaks = Object.keys(files).length;
    this.showMenu();
  }

  onlineMenuKeys(pick: PlayerPick): boolean {
    const { controls } = this.config;
    let changed = false;
    for (const k of controls.players) {
      if (this.mode === 'team') changed = this.teamPickKeys(pick, k) || changed;
      else {
        const ids = this.duelChoices(), idx = ids.indexOf(pick.ship);
        const move = (d: number) => { pick.ship = ids[(idx + d + ids.length) % ids.length]; pick.ready = false; changed = true; };
        if (this.keys.consumeRepeating(k.thrust) || this.keys.consumeRepeating(k.left)) move(-1);
        if (this.keys.consumeRepeating(k.down) || this.keys.consumeRepeating(k.right)) move(1);
      }
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
      this.keys.consume(k.secondary); // no human/computer switch online
    }
    return changed;
  }

  sendPick() {
    if (!this.online) return;
    const p = this.picks[this.online.me];
    this.online.link.send({ type: 'pick', ship: p.ship, ready: !!p.ready, budget: p.budget, team: p.team });
  }

  setOnlineReady(): void {
    if (!this.online) return;
    const p = this.picks[this.online.me];
    p.ready = true;
    this.sendPick();
    this.render();
    this.maybeStartOnline();
  }

  /** Host: once both players are ready, pick a seed and start the same match on both screens. */
  maybeStartOnline() {
    const o = this.online;
    if (!o || o.me !== 0 || !this.picks.every((p) => p.ready)) return;
    // Both teams must fit their budgets (the guest's was checked as it arrived; this catches a config change since).
    if (this.mode === 'team' && !this.picks.every((p) => p.team && teamFits(p.team, p.budget, this.config.ships, this.config.teams))) return;
    const start: StartInfo & { type: 'start' } = {
      type: 'start',
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      mode: this.mode,
      ships: this.picks.map((p) => this.resolveShip(p.ship)), // the host draws Random picks for both
      teams: this.mode === 'team' ? this.picks.map((p) => p.team) : null,
      delayTicks: Math.round(this.config.net.inputDelayMs / 1000 / this.config.game.physics.timestep),
    };
    o.link.send(start);
    this.beginOnlineMatch(start);
  }

  /** Guest: the host's start message, checked; null to ignore it. */
  checkStart(msg: NetMessage): StartInfo | null {
    const isShip = (id: string) => !!this.shipById(id);
    const ships = checkTeam(msg.ships, isShip, 2);
    if (!ships || ships.length !== 2) return null;
    if (!Number.isInteger(msg.seed) || msg.seed < 0 || msg.seed > 0xffffffff) return null;
    if (!Number.isInteger(msg.delayTicks) || msg.delayTicks < 1 || msg.delayTicks > 600) return null;
    let teams: string[][] | null = null;
    if (msg.mode === 'team') {
      if (!Array.isArray(msg.teams) || msg.teams.length !== 2) return null;
      teams = msg.teams.map((t: unknown) => checkTeam(t, isShip)).filter((t: string[] | null): t is string[] => !!t);
      if (teams.length !== 2) return null;
    }
    return { seed: msg.seed, mode: teams ? 'team' : 'duel', ships, teams, delayTicks: msg.delayTicks };
  }

  beginOnlineMatch({ seed, mode, ships, teams, delayTicks }: StartInfo): void {
    const o = this.online!;
    ships.forEach((id, i) => { if (this.picks[i].ship !== RANDOM_SHIP) this.picks[i].ship = id; this.picks[i].human = true; });
    for (const p of this.picks) p.ready = false;
    o.start = { seed, delayTicks };
    this.mode = mode === 'team' && teams ? 'team' : 'duel';
    if (this.mode === 'team' && teams) {
      teams.forEach((t, i) => { this.picks[i].team = t.slice(); });
      this.teamMatch = new TeamMatch(teams, this.config.teams);
      this.beginOnlineDuel();
      return;
    }
    this.teamMatch = null;
    this.newWorld(ships.map((id) => this.ship(id)), [true, true], seed);
    this.beginLockstep();
  }

  /** Team battle online: the next duel, from the shared seed, on both screens. */
  beginOnlineDuel() {
    const o = this.online!, tm = this.teamMatch!;
    const { ids, crew, energy } = tm.nextDuel();
    o.next = null;
    o.duelSent = false;
    this.newWorld(ids.map((id) => this.ship(id)), [true, true], (o.start!.seed + tm.duels.length * 7919) >>> 0, { crew, energy });
    this.beginLockstep();
  }

  beginLockstep(): void {
    const o = this.online!, world = this.world!;
    const delayTicks = o.start!.delayTicks;
    o.lock = new Lockstep({
      world,
      me: o.me,
      delayTicks,
      hashEvery: Math.round(this.config.net.hashCheckSeconds / world.dt),
      send: (m) => o.link.send(m),
    });
    o.lock.onPause = () => { this.pauseChoice = 0; this.sound.reset(); this.render(); };
    o.stalled = 0;
    this.state = 'playing';
    this.setOverlay(null);
    this.keys.clearPressed();
  }

  /** Online: either set of keys flies your ship. */
  localInput(): Input {
    const a = this.keys.player(0), b = this.keys.player(1);
    return { thrust: a.thrust || b.thrust, left: a.left || b.left, right: a.right || b.right, primary: a.primary || b.primary, secondary: a.secondary || b.secondary };
  }

  stepOnline(lock: Lockstep, dt: number): void {
    const online = this.online!, world = this.world!;
    // Don't bank more than a quarter second while waiting, or we'd fast-forward in a burst.
    this.acc = Math.min(this.acc + dt, 0.25);
    let steps = 0, waiting = false;
    while (this.acc >= world.dt && steps < 30) {
      if (!lock.advance(this.localInput())) { waiting = true; break; }
      this.acc -= world.dt;
      steps++;
    }
    lock.flush();
    online.stalled = waiting && !steps ? online.stalled + dt : 0;
    if (!world.over) return;
    if (!this.teamMatch) { this.showResult(); return; }
    // Team battle: the host says how the duel ended (the guest's world could be a hair off).
    if (online.me === 0 && !online.duelSent) {
      online.duelSent = true;
      const r = TeamMatch.resultOf(world);
      online.link.send({ type: 'duel', k: this.teamMatch.duels.length, crew: r.crew, energy: r.energy });
      this.onlineDuelOver(r);
    }
  }

  onlineDuelOver({ crew, energy }: DuelResult): void {
    if (this.online) this.online.lock = null; // this duel's lockstep is done; ships drift until the next one
    this.endDuel({ crew, energy });
  }

  /** Online between duels: say we're ready; the next duel starts once both are. */
  sendNextReady(): void {
    const o = this.online;
    if (!o || !this.teamMatch || o.next?.me) return;
    o.next = { me: true, them: o.next?.them ?? false };
    o.link.send({ type: 'next', k: this.teamMatch.duels.length });
    this.render();
    this.maybeNextOnlineDuel();
  }

  maybeNextOnlineDuel() {
    const o = this.online;
    if (this.state !== 'between' || !o?.next?.me || !o.next.them) return;
    this.beginOnlineDuel();
  }

  /** Close the connection and go back to local play. `reason` is shown if the other side caused it. */
  leaveOnline({ reason, quiet }: { reason?: string; quiet?: boolean } = {}): void {
    this.pendingLink?.close();
    this.pendingLink = null;
    clearInterval(this.pingTimer);
    const o = this.online;
    this.online = null;
    if (o) {
      o.link.send({ type: 'bye' });
      setTimeout(() => o.link.close(), 200);
    }
    // A guest who played with the host's config goes back to their own.
    if (this.config.game !== this.ownConfig.game) { this.useGameConfig(this.ownConfig); if (quiet) this.startDemo(); }
    if (quiet) { this.render(); return; }
    this.picks[1].human = false;
    this.showMenu();
    if (reason) this.toast(reason);
  }

  toast(text: string, ms = 6000): void {
    this.toastText = text;
    this.render();
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastText = null; this.render(); }, ms);
  }
}

boot();
