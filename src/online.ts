// Online play around a match: the host / join dialog (OnlineLobby), and the
// session once both browsers are connected (OnlineSession): the handshake,
// the shared ship picker, starting matches and team-battle duels on both
// screens, and leaving. The connection and the lockstep itself are in net.ts,
// the messages in protocol.ts. Game (main.ts) owns the menu, the world and the
// UI; a session reads and changes them through `this.game`.

import { loadConfig, browserReadJson } from './config.ts';
import { tweakedReadJson, checkTweakFiles } from './tweaks.ts';
import { CONFIG_VERSION, migrateTweaks } from './migrations.ts';
import { NetLink, Lockstep, hashText } from './net.ts';
import { PROTOCOL_VERSION, isInt, isNum, type MatchMode, type Received, type SessionMessage } from './protocol.ts';
import { TeamMatch, checkTeam, checkDuelResult, teamFits } from './teams.ts';
import { RANDOM_SHIP } from './ui.tsx';
import type { Game, PlayerPick } from './main.ts';
import type { DuelResult } from './teams.ts';
import type { Config, Input, TweakFiles } from './types.ts';

/** What the host sends to start a match, once checked. */
type StartInfo = Omit<Extract<SessionMessage, { type: 'start' }>, 'type'>;

/** The host / join dialog: a room code to share, or one to type. */
export class OnlineLobby {
  game: Game;
  code: string | null = null;
  /** The invite link for `code`. */
  link = '';
  joinCode = '';
  status = '';
  error = false;
  /** The connection being made, until it connects or fails. */
  pending: NetLink | null = null;

  constructor(game: Game) { this.game = game; }

  /** Show the dialog afresh (optionally joining a code straight away). */
  open(code?: string): void {
    Object.assign(this, { code: null, link: '', joinCode: code ?? '', status: '', error: false });
    this.game.setOverlay('online');
    if (code) this.join(code);
  }

  setJoinCode(code: string): void {
    this.joinCode = code;
    this.game.render();
  }

  setStatus(text: string, isError = false): void {
    Object.assign(this, { status: text, error: isError });
    this.game.render();
  }

  async host(): Promise<void> {
    const link = this.newLink();
    this.setStatus('Contacting the matchmaking server...');
    try {
      const code = await link.host(() => this.connected(link, 0, code));
      if (this.pending !== link) return;
      const url = new URL(location.href);
      url.search = `?join=${code}`;
      url.hash = '';
      Object.assign(this, { code, link: url.href });
      this.setStatus('Waiting for your opponent to join...');
    } catch (err) {
      this.failed(link, err);
    }
  }

  async join(raw: string): Promise<void> {
    const link = this.newLink();
    this.setStatus('Connecting...');
    try {
      const code = await link.join(raw);
      if (this.pending !== link) return;
      this.connected(link, 1, code);
    } catch (err) {
      this.failed(link, err);
    }
  }

  /** Drop a connection still being made. */
  cancel(): void {
    this.pending?.close();
    this.pending = null;
  }

  newLink(): NetLink {
    this.cancel();
    this.pending = new NetLink(this.game.config.net);
    return this.pending;
  }

  connected(link: NetLink, me: number, code: string): void {
    this.pending = null;
    this.game.connectOnline(link, me, code);
  }

  failed(link: NetLink, err: unknown): void {
    if (this.pending !== link) return;
    console.error(err);
    link.close();
    this.pending = null;
    const e = err as { type?: string; message?: string } | null;
    const msg = e?.type === 'browser-incompatible' ? 'This browser cannot do peer-to-peer connections.'
      : /Failed to fetch|import/i.test(String(e?.message)) ? 'Could not load the online play library. Are you online?'
        : String(e?.message ?? err);
    this.setStatus(msg, true);
  }
}

/** A live connection to the other browser. */
export class OnlineSession {
  game: Game;
  link: NetLink;
  /** 0 = host (left column, player 1), 1 = guest. */
  me: number;
  code: string;
  /** The running match's lockstep, if any. */
  lock: Lockstep | null = null;
  /** Round-trip time in ms, once measured. */
  rtt: number | null = null;
  /** performance.now() of the last message. */
  heard = performance.now();
  /** Seconds spent waiting on the other side mid-match. */
  stalled = 0;
  /** Hash of the game, ship and team config in use: both sides must match. */
  configHash: string;
  /** Guest playing with the host's tweaks: how many files they change. */
  hostTweaks?: number;
  /** The running match's seed and input delay. */
  start?: { seed: number; delayTicks: number };
  /** Team battles, between duels: who is ready for the next one. */
  next: { me: boolean; them: boolean } | null = null;
  /** Host, team battles: this duel's result has been sent. */
  duelSent = false;
  pingTimer?: ReturnType<typeof setInterval>;

  constructor(game: Game, link: NetLink, me: number, code: string) {
    this.game = game;
    this.link = link;
    this.me = me;
    this.code = code;
    this.configHash = configHash(game.config);
  }

  /** Both browsers are connected: start listening and say hello. Call once game.online is this session. */
  begin(): void {
    const { game, link, me } = this;
    link.onMessage = (msg) => this.receive(msg);
    link.onClose = () => game.leaveOnline({ reason: 'Your opponent left the game.' });
    link.send({ type: 'hello', v: PROTOCOL_VERSION, config: this.configHash });
    // Host is always player 1 (left column), the guest player 2.
    game.picks.forEach((p) => { p.human = true; p.ready = false; });
    // Both sides start in the host's mode.
    if (me === 0) link.send({ type: 'mode', mode: game.mode });
    this.pingTimer = setInterval(() => {
      if (game.online !== this) return;
      link.send({ type: 'ping', ts: performance.now() });
      if (performance.now() - this.heard > Math.max(5000, game.config.net.connectTimeoutSeconds * 500)) {
        game.leaveOnline({ reason: 'Lost the connection to your opponent.' });
      }
    }, game.config.net.pingSeconds * 1000);
  }

  /** Say goodbye and hang up. */
  close(): void {
    clearInterval(this.pingTimer);
    this.link.send({ type: 'bye' });
    setTimeout(() => this.link.close(), 200);
  }

  /** A message from the other browser. Every field is checked before it is used. */
  receive(msg: Received): void {
    const g = this.game;
    if (g.online !== this) return; // a session we already left
    this.heard = performance.now();
    if (this.lock?.receive(msg)) return;
    const them = 1 - this.me;
    switch (msg.type) {
      case 'hello':
        if (msg.v === PROTOCOL_VERSION && msg.config !== this.configHash) {
          // Different config: the host sends its tweaks and the guest plays with them for this session.
          if (this.me === 0) this.link.send({ type: 'tweaks', files: g.tweaks.files ?? {}, configVersion: CONFIG_VERSION, config: this.configHash });
          break;
        }
        if (msg.v !== PROTOCOL_VERSION) {
          g.leaveOnline({ reason: 'You and your opponent are running different versions of the game. Both reload the page and try again.' });
        }
        break;
      case 'tweaks': if (this.me === 1) this.useHostTweaks(msg); break;
      case 'ping': if (isNum(msg.ts)) this.link.send({ type: 'pong', ts: msg.ts }); break;
      case 'pong': if (isNum(msg.ts)) this.rtt = performance.now() - msg.ts; break;
      case 'pick': {
        const pick = g.picks[them];
        const t = g.config.teams;
        const ship = typeof msg.ship === 'string' && (msg.ship === RANDOM_SHIP || g.shipById(msg.ship)) ? msg.ship : pick.ship;
        const budget = isNum(msg.budget) ? Math.max(t.minBudget, Math.min(t.maxBudget, Math.round(msg.budget))) : pick.budget;
        const sent = checkTeam(msg.team, (id) => !!g.shipById(id));
        // A team worth more than its budget (or breaking the repeat rules) can only come from a
        // modified game: keep the last team shown and don't let them be ready.
        const fits = !!sent && teamFits(sent, budget, g.config.ships, t);
        const team = fits ? sent : pick.team;
        // If their pick changed after I readied, I haven't seen what I'd be playing against: unready.
        const changed = ship !== pick.ship || budget !== pick.budget || String(team) !== String(pick.team);
        Object.assign(pick, { ship, budget, team, ready: !!msg.ready && (fits || g.mode !== 'team') });
        const mine = g.picks[this.me];
        if (changed && mine.ready) { mine.ready = false; this.sendPick(); }
        g.render();
        this.maybeStart();
        break;
      }
      case 'start': {
        const start = this.me === 1 && this.checkStart(msg);
        if (start) this.beginMatch(start);
        break;
      }
      case 'mode': if (g.state === 'menu' || g.state === 'over') g.setMode(msg.mode, { fromNet: true }); break;
      // Team battles: the host's word on how each duel ended, so both screens agree.
      case 'duel': {
        if (this.me !== 1 || !g.teamMatch || msg.k !== g.teamMatch.duels.length || !g.world) break;
        const limits = g.world.ships.map((s) => ({ crewMax: s.crewMax, energyMax: s.cfg.energy.max }));
        const result = checkDuelResult(msg, limits);
        if (result) this.duelOver(result);
        break;
      }
      case 'next':
        this.next = { me: this.next?.me ?? false, them: true };
        g.render();
        this.maybeNextDuel();
        break;
      case 'bye': g.leaveOnline({ reason: 'Your opponent left the game.' }); break;
      default: break;
    }
  }

  /** Guest: load the game with the host's tweaks (on top of this site's files) and play with that. */
  async useHostTweaks({ files: sent, configVersion, config }: Extract<Received, { type: 'tweaks' }>): Promise<void> {
    const g = this.game;
    let loaded: Config | undefined;
    let files: TweakFiles = {};
    try {
      // Treat the host's tweaks like an imported file: checked shape, then loaded through the
      // same type checks as any config (loadConfig). They are only kept in memory, never saved.
      files = checkTweakFiles(sent);
      if (configVersion !== undefined && !isInt(configVersion)) throw new Error('bad configVersion');
      // A host on an older build may send tweaks in an older format: update them the same way saved ones are.
      const m = migrateTweaks(files, configVersion ?? 1);
      if (m.newer) throw new Error('tweaks from a newer build');
      files = m.files;
      loaded = await loadConfig(tweakedReadJson(browserReadJson, files));
    } catch (err) {
      console.error(err);
    }
    if (g.online !== this) return; // left while loading
    const hash = loaded ? configHash(loaded) : '';
    if (!loaded || hash !== config) {
      g.leaveOnline({ reason: !loaded ? 'Your opponent\'s config tweaks could not be used, so you left their game.' : 'You and your opponent are running different versions of the game (or of its config files). Both reload the page and try again.' });
      return;
    }
    g.useGameConfig(loaded);
    this.configHash = hash;
    this.hostTweaks = Object.keys(files).length;
    g.showMenu();
  }

  /** The picker keys: either set of keys drives this player's own column. Returns whether anything changed. */
  menuKeys(pick: PlayerPick): boolean {
    const g = this.game, keys = g.keys;
    let changed = false;
    for (const k of g.config.controls.players) {
      if (g.mode === 'team') changed = g.teamPickKeys(pick, k) || changed;
      else {
        const ids = g.duelChoices(), idx = ids.indexOf(pick.ship);
        const move = (d: number) => { pick.ship = ids[(idx + d + ids.length) % ids.length]; pick.ready = false; changed = true; };
        if (keys.consumeRepeating(k.thrust) || keys.consumeRepeating(k.left)) move(-1);
        if (keys.consumeRepeating(k.down) || keys.consumeRepeating(k.right)) move(1);
      }
      if (keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
      keys.consume(k.secondary); // no human/computer switch online
    }
    return changed;
  }

  /** Tell the other side what this player has picked. */
  sendPick(): void {
    const p = this.game.picks[this.me];
    this.link.send({ type: 'pick', ship: p.ship, ready: !!p.ready, budget: p.budget, team: p.team });
  }

  /** Fight / Rematch / Enter online: this player is ready. */
  setReady(): void {
    this.game.picks[this.me].ready = true;
    this.sendPick();
    this.game.render();
    this.maybeStart();
  }

  /** Host: once both players are ready, pick a seed and start the same match on both screens. */
  maybeStart(): void {
    const g = this.game;
    if (this.me !== 0 || !g.picks.every((p) => p.ready)) return;
    // Both teams must fit their budgets (the guest's was checked as it arrived; this catches a config change since).
    if (g.mode === 'team' && !g.picks.every((p) => p.team && teamFits(p.team, p.budget, g.config.ships, g.config.teams))) return;
    const start: StartInfo = {
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      mode: g.mode,
      ships: g.picks.map((p) => g.resolveShip(p.ship)), // the host draws Random picks for both
      teams: g.mode === 'team' ? g.picks.map((p) => p.team) : null,
      delayTicks: Math.round(g.config.net.inputDelayMs / 1000 / g.config.game.physics.timestep),
    };
    this.link.send({ type: 'start', ...start });
    this.beginMatch(start);
  }

  /** Guest: the host's start message, checked; null to ignore it. */
  checkStart(msg: Extract<Received, { type: 'start' }>): StartInfo | null {
    const isShip = (id: string) => !!this.game.shipById(id);
    const ships = checkTeam(msg.ships, isShip, 2);
    if (!ships || ships.length !== 2) return null;
    const { seed, delayTicks } = msg;
    if (!isInt(seed) || seed < 0 || seed > 0xffffffff) return null;
    if (!isInt(delayTicks) || delayTicks < 1 || delayTicks > 600) return null;
    let teams: string[][] | null = null;
    if (msg.mode === 'team') {
      if (!Array.isArray(msg.teams) || msg.teams.length !== 2) return null;
      teams = msg.teams.map((t: unknown) => checkTeam(t, isShip)).filter((t): t is string[] => !!t);
      if (teams.length !== 2) return null;
    }
    const mode: MatchMode = teams ? 'team' : 'duel';
    return { seed, mode, ships, teams, delayTicks };
  }

  beginMatch({ seed, mode, ships, teams, delayTicks }: StartInfo): void {
    const g = this.game;
    ships.forEach((id, i) => { if (g.picks[i].ship !== RANDOM_SHIP) g.picks[i].ship = id; g.picks[i].human = true; });
    for (const p of g.picks) p.ready = false;
    this.start = { seed, delayTicks };
    g.mode = mode === 'team' && teams ? 'team' : 'duel';
    if (g.mode === 'team' && teams) {
      teams.forEach((t, i) => { g.picks[i].team = t.slice(); });
      g.teamMatch = new TeamMatch(teams, g.config.teams);
      this.beginDuel();
      return;
    }
    g.teamMatch = null;
    g.newWorld(ships.map((id) => g.ship(id)), [true, true], seed);
    this.beginLockstep();
  }

  /** Team battle: the next duel, from the shared seed, on both screens. */
  beginDuel(): void {
    const g = this.game, tm = g.teamMatch!;
    const { ids, crew, energy } = tm.nextDuel();
    this.next = null;
    this.duelSent = false;
    g.newWorld(ids.map((id) => g.ship(id)), [true, true], (this.start!.seed + tm.duels.length * 7919) >>> 0, { crew, energy });
    this.beginLockstep();
  }

  beginLockstep(): void {
    const g = this.game, world = g.world!;
    this.lock = new Lockstep({
      world,
      me: this.me,
      delayTicks: this.start!.delayTicks,
      hashEvery: Math.round(g.config.net.hashCheckSeconds / world.dt),
      send: (m) => this.link.send(m),
    });
    this.lock.onPause = () => { g.pauseChoice = 0; g.sound.reset(); g.render(); };
    this.stalled = 0;
    g.beginPlaying();
  }

  /** Online: either set of keys flies your ship. */
  localInput(): Input {
    const keys = this.game.keys;
    const a = keys.player(0), b = keys.player(1);
    return { thrust: a.thrust || b.thrust, left: a.left || b.left, right: a.right || b.right, primary: a.primary || b.primary, secondary: a.secondary || b.secondary };
  }

  /** Run the match for one frame: as many ticks as both players' inputs allow. */
  step(lock: Lockstep, dt: number): void {
    const g = this.game, world = g.world!;
    // Don't bank more than a quarter second while waiting, or we'd fast-forward in a burst.
    g.acc = Math.min(g.acc + dt, 0.25);
    let steps = 0, waiting = false;
    while (g.acc >= world.dt && steps < 30) {
      if (!lock.advance(this.localInput())) { waiting = true; break; }
      g.acc -= world.dt;
      steps++;
    }
    lock.flush();
    this.stalled = waiting && !steps ? this.stalled + dt : 0;
    if (!world.over) return;
    if (!g.teamMatch) { g.showResult(); return; }
    // Team battle: the host says how the duel ended (the guest's world could be a hair off).
    if (this.me === 0 && !this.duelSent) {
      this.duelSent = true;
      const r = TeamMatch.resultOf(world);
      this.link.send({ type: 'duel', k: g.teamMatch.duels.length, crew: r.crew, energy: r.energy });
      this.duelOver(r);
    }
  }

  duelOver(result: DuelResult): void {
    this.lock = null; // this duel's lockstep is done; ships drift until the next one
    this.game.endDuel(result);
  }

  /** Between duels: say we're ready; the next duel starts once both are. */
  sendNextReady(): void {
    const tm = this.game.teamMatch;
    if (!tm || this.next?.me) return;
    this.next = { me: true, them: this.next?.them ?? false };
    this.link.send({ type: 'next', k: tm.duels.length });
    this.game.render();
    this.maybeNextDuel();
  }

  maybeNextDuel(): void {
    if (this.game.state !== 'between' || !this.next?.me || !this.next.them) return;
    this.beginDuel();
  }
}

/** Fingerprint of the config both sides must share. */
function configHash({ game, ships, teams }: Pick<Config, 'game' | 'ships' | 'teams'>): string {
  return hashText(JSON.stringify({ game, ships, teams }));
}
