// Browser entry point: loads config, runs the menu, matches, HUD and game loop.

import { loadConfig, browserReadJson } from './config.js';
import { TweakStore, tweakedReadJson, checkTweakFiles } from './tweaks.js';
import { CONFIG_VERSION, migrateTweaks } from './migrations.js';
import { ConfigEditor } from './editor.js';
import { World } from './sim.js';
import { AIPilot } from './ai.js';
import { Renderer } from './render.js';
import { Keyboard, keyLabel } from './input.js';
import { Sound } from './audio.js';
import { NetLink, Lockstep, PROTOCOL_VERSION, hashText } from './net.js';
import { drawTeam, teamScore, TeamMatch, checkTeam, checkDuelResult, teamFits } from './teams.js';

const $ = (sel) => document.querySelector(sel);
/** The duel picker's "Random" choice: a different ship is drawn at the start of every fight. */
const RANDOM_SHIP = 'random';

let PLAYER_COLORS = ['#4fd1ff', '#ff7a59'];

async function boot() {
  // Saved config tweaks apply on top of the files in config/. ?notweaks skips them for one visit.
  const store = new TweakStore();
  const tweaksOff = new URLSearchParams(location.search).has('notweaks');
  const tweaks = tweaksOff ? {} : store.load();
  let config;
  try {
    config = await loadConfig(tweakedReadJson(browserReadJson, tweaks));
  } catch (err) {
    showFatal(err, Object.keys(tweaks).length ? store : null);
    return;
  }
  const game = new Game(config, { files: tweaks, tweaked: Object.keys(tweaks).length, tweaksOff, saved: Object.keys(store.load()).length });
  window.kirbyMelee = game; // handy for console tinkering and automated tests
  // Saved tweaks that had to be updated for a new config format, and lost something on the way.
  if (!tweaksOff && store.warnings.length) game.toast(store.warnings.join(' '), 15000);
  game.start();
  // A shared link (?join=CODE) drops straight into that online game.
  const join = new URLSearchParams(location.search).get('join');
  if (join) game.openOnline(join);
}

function showFatal(err, store) {
  console.error(err);
  const box = $('#fatal');
  box.hidden = false;
  box.querySelector('pre').textContent = String(err?.message ?? err);
  if (store) {
    // A saved tweak broke the config: offer a way out without opening the console.
    box.querySelector('.tweaks').hidden = false;
    const go = (url) => { url.searchParams.delete('join'); location.assign(url.href); };
    $('#btn-fatal-notweaks').onclick = () => { const u = new URL(location.href); u.searchParams.set('notweaks', ''); go(u); };
    $('#btn-fatal-reset').onclick = () => { store.clear(); const u = new URL(location.href); u.searchParams.delete('notweaks'); go(u); };
  }
  if (location.protocol === 'file:') {
    box.querySelector('pre').textContent += '\n\nBrowsers block loading JSON from file:// pages. Start a local web server instead, for example:\n  python3 -m http.server 8000\nthen open http://localhost:8000';
  }
}

class Game {
  constructor(config, tweaks = {}) {
    this.config = config;
    this.tweaks = tweaks;
    this.ownConfig = { game: config.game, ships: config.ships, teams: config.teams }; // put back after playing with the host's tweaks
    PLAYER_COLORS = config.game.render?.playerColors ?? PLAYER_COLORS;
    this.renderer = new Renderer($('#view'), config.game);
    this.keys = new Keyboard(config.controls);
    this.sound = new Sound(config.sound);
    this.state = 'menu'; // menu | playing | paused | between (team battle, between duels) | over
    this.world = null;
    this.controllers = [];
    this.acc = 0;
    this.picks = [
      { ship: config.ships[0].id, human: true },
      { ship: (config.ships[1] ?? config.ships[0]).id, human: false },
    ];
    // Team battles: each player has their own budget (a handicap when they differ) and a random team.
    this.mode = 'duel'; // duel | team
    this.teamMatch = null;
    for (const p of this.picks) { p.budget = config.teams.defaultBudget; this.rollTeam(p); }
    this.buildMenu();
    this.buildModeTabs();
    this.setupShipTips();
    this.buildHud();
    this.setupSoundToggle();
    $('#btn-fight').addEventListener('click', () => this.startMatch());
    $('#btn-rematch').addEventListener('click', () => this.startMatch());
    // Enter on a focused button would also fire its click; let the key handler own Enter.
    document.querySelectorAll('button').forEach((b) => b.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); }));
    $('#btn-menu').addEventListener('click', () => this.showMenu());
    $('#btn-next').addEventListener('click', () => this.nextDuelPressed());
    $('#btn-between-quit').addEventListener('click', () => (this.online ? this.leaveOnline() : this.showMenu()));
    $('#btn-resume').addEventListener('click', () => this.togglePause());
    $('#btn-quit').addEventListener('click', () => (this.online ? this.leaveOnline() : this.showMenu()));
    this.setupOnlineUi();
    this.setupEditor();
  }

  start() {
    this.startDemo();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- menu

  buildMenu() {
    const { ships, controls } = this.config;
    $('#players').innerHTML = '';
    this.picks.forEach((pick, i) => {
      const col = document.createElement('section');
      col.className = 'player';
      col.style.setProperty('--pc', PLAYER_COLORS[i]);
      const k = controls.players[i];
      col.innerHTML = `
        <h2>Player ${i + 1}<span class="who"></span></h2>
        <div class="toggle">
          <button data-human="1">Human</button><button data-human="0">Computer</button>
        </div>
        <p class="keys duel-only">Pick: <b>${esc(keyLabel(k.thrust))}</b> up, <b>${esc(keyLabel(k.down ?? k.right))}</b> down &middot; <b>${esc(keyLabel(k.secondary))}</b> human/computer &middot; <b>${esc(keyLabel(k.primary))}</b> ready</p>
        <p class="keys team-only">Budget: <b>${esc(keyLabel(k.thrust))}</b> more, <b>${esc(keyLabel(k.down ?? k.right))}</b> less &middot; <b>${esc(keyLabel(k.left))}</b>/<b>${esc(keyLabel(k.right))}</b> new team &middot; <b>${esc(keyLabel(k.secondary))}</b> human/computer &middot; <b>${esc(keyLabel(k.primary))}</b> ready</p>
        <p class="keys fly">In battle: ${esc(keyLabel(k.left))} ${esc(keyLabel(k.thrust))} ${esc(keyLabel(k.right))} fly &middot; <b>${esc(keyLabel(k.primary))}</b> primary &middot; <b>${esc(keyLabel(k.secondary))}</b> special</p>
        <div class="ready">READY</div>
        <ul class="ships duel-only"></ul>
        <div class="team-pick team-only">
          <div class="budget"><button data-step="-1" title="Smaller budget">&minus;</button><span class="val"></span><button data-step="1" title="Bigger budget">+</button><span class="pts"></span><button class="reroll" title="Draw a new random team">New team</button></div>
          <ol class="team-list"></ol>
        </div>`;
      const list = col.querySelector('.ships');
      const choose = (id) => {
        if (this.online && i !== this.online.me) return; // the other player picks their own ship
        pick.ship = id;
        if (this.online) { pick.ready = false; this.sendPick(); }
        this.refreshMenu();
      };
      const rnd = document.createElement('li');
      rnd.dataset.id = RANDOM_SHIP;
      rnd.className = 'ship-card random';
      rnd.innerHTML = randomCardHtml();
      rnd.addEventListener('click', () => choose(RANDOM_SHIP));
      list.appendChild(rnd);
      for (const s of ships) {
        const li = document.createElement('li');
        li.dataset.id = s.id;
        li.dataset.tipShip = s.id;
        li.className = 'ship-card';
        li.innerHTML = shipCardHtml(s);
        li.addEventListener('click', () => choose(s.id));
        list.appendChild(li);
      }
      col.querySelectorAll('.toggle button').forEach((b) => b.addEventListener('click', () => { pick.human = b.dataset.human === '1'; this.refreshMenu(); }));
      const mine = () => !this.online || i === this.online.me;
      col.querySelectorAll('.budget button[data-step]').forEach((b) => b.addEventListener('click', () => {
        if (!mine()) return;
        this.changeBudget(pick, Number(b.dataset.step));
        this.pickChanged(pick);
      }));
      col.querySelector('.reroll').addEventListener('click', () => {
        if (!mine()) return;
        this.rollTeam(pick);
        this.pickChanged(pick);
      });
      $('#players').appendChild(col);
    });
    this.refreshMenu();
  }

  refreshMenu() {
    document.querySelectorAll('#players .player').forEach((col, i) => {
      const pick = this.picks[i];
      col.querySelectorAll('.ships li').forEach((li) => li.classList.toggle('sel', li.dataset.id === pick.ship));
      col.querySelector('.budget .val').textContent = pick.budget;
      col.querySelector('.budget .pts').innerHTML = `${esc(teamScore(pick.team, (id) => this.shipById(id)))} pts spent<br>${pick.team.length} ship${pick.team.length === 1 ? '' : 's'}`;
      col.querySelector('.team-list').innerHTML = pick.team.map((id) => {
        const s = this.shipById(id);
        return `<li class="ship-card" data-tip-ship="${esc(s.id)}">${shipCardHtml(s)}</li>`;
      }).join('');
      col.querySelectorAll('.toggle button').forEach((b) => b.classList.toggle('sel', (b.dataset.human === '1') === pick.human));
      col.querySelector('.keys.fly').style.visibility = pick.human ? 'visible' : 'hidden';
      col.querySelector('h2 .who').textContent = !this.online ? '' : i === this.online.me ? ' (you)' : ' (online)';
      col.classList.toggle('remote', !!this.online && i !== this.online.me);
      col.classList.toggle('is-ready', !!pick.ready);
      const sel = col.querySelector('.ships li.sel');
      if (sel && this.state === 'menu' && this.mode === 'duel') sel.scrollIntoView({ block: 'nearest' });
    });
    document.body.classList.toggle('mode-team', this.mode === 'team');
    document.querySelectorAll('#mode-tabs button').forEach((b) => b.classList.toggle('sel', b.dataset.mode === this.mode));
  }

  // ---------------------------------------------------------------- team setup

  buildModeTabs() {
    const key = this.config.controls.mode;
    if (key) $('#mode-tabs .key').textContent = `${esc(keyLabel(key))} switches`;
    document.querySelectorAll('#mode-tabs button').forEach((b) => b.addEventListener('click', () => { this.setMode(b.dataset.mode); b.blur(); }));
  }

  setMode(mode, { fromNet = false } = {}) {
    if (mode !== 'duel' && mode !== 'team') return;
    if (mode !== this.mode) {
      this.mode = mode;
      for (const p of this.picks) p.ready = false;
      if (this.online && !fromNet) { this.online.link.send({ type: 'mode', mode }); this.sendPick(); }
    }
    this.refreshMenu();
    this.refreshOnlineOver();
  }

  /** Hovering a ship in a team list shows its full stat sheet. */
  setupShipTips() {
    const tip = $('#ship-tip');
    let shown = null;
    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest?.('[data-tip-ship]');
      if (el === shown) return;
      shown = el;
      if (!el) { tip.hidden = true; return; }
      tip.innerHTML = shipSheetHtml(this.shipById(el.dataset.tipShip));
      tip.hidden = false;
      // On the outer side of the player's column (left for Player 1, right for Player 2), so it
      // never covers the other team. On a narrow screen it slides over its own column instead.
      const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
      const box = (el.closest('.player, .side') ?? el).getBoundingClientRect();
      const gap = 12, vw = window.innerWidth, vh = window.innerHeight;
      const outerIsLeft = box.left + box.width / 2 < vw / 2;
      const x = outerIsLeft ? Math.max(gap, box.left - gap - t.width) : Math.min(box.right + gap, vw - gap - t.width);
      const y = Math.min(Math.max(gap, r.top + r.height / 2 - t.height / 2), vh - t.height - gap);
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
    });
    // A list redraw (new team, budget change) can remove the hovered row.
    const hide = () => { shown = null; tip.hidden = true; };
    document.addEventListener('keydown', hide);
    document.documentElement.addEventListener('mouseleave', hide);
  }

  /** Draw a new random team that fits this player's budget. */
  rollTeam(pick) {
    pick.team = drawTeam(this.config.ships, pick.budget, this.config.teams);
  }

  changeBudget(pick, dir) {
    const t = this.config.teams;
    const b = Math.max(t.minBudget, Math.min(t.maxBudget, pick.budget + dir * t.budgetStep));
    if (b === pick.budget) return;
    pick.budget = b;
    this.rollTeam(pick);
  }

  /** A player changed their pick in the menu: they are no longer ready, and the other side hears about it online. */
  pickChanged(pick) {
    pick.ready = false;
    if (this.online) this.sendPick();
    this.refreshMenu();
  }

  /** Each player drives their own column of the picker with their own flight keys. */
  menuKeys() {
    const { ships, controls } = this.config;
    let changed = false;
    this.picks.forEach((pick, i) => {
      // Online, this browser drives only its own column, with either set of keys.
      if (this.online) { if (i === this.online.me) changed = this.onlineMenuKeys(pick) || changed; return; }
      const k = controls.players[i];
      if (this.mode === 'team') changed = this.teamPickKeys(pick, k) || changed;
      else {
        const ids = this.duelChoices(), idx = ids.indexOf(pick.ship);
        const move = (d) => { pick.ship = ids[(idx + d + ids.length) % ids.length]; pick.ready = false; changed = true; };
        if (this.keys.consume(k.thrust) || this.keys.consume(k.left)) move(-1);
        if ((k.down && this.keys.consume(k.down)) || this.keys.consume(k.right)) move(1);
      }
      if (this.keys.consume(k.secondary)) { pick.human = !pick.human; pick.ready = false; changed = true; }
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
    });
    if (changed) this.refreshMenu();
    if (this.online) { if (changed) this.sendPick(); return; }
    // Start once every human is ready (computer players are always ready), and at least one human pressed ready.
    const humans = this.picks.filter((p) => p.human);
    if (changed && humans.length && humans.every((p) => p.ready)) this.startMatch();
  }

  /** Team mode picker keys: thrust / down change the budget, left / right draw a new team. */
  teamPickKeys(pick, k) {
    let changed = false;
    const budget = (d) => { this.changeBudget(pick, d); pick.ready = false; changed = true; };
    if (this.keys.consume(k.thrust)) budget(1);
    if (k.down && this.keys.consume(k.down)) budget(-1);
    if (this.keys.consume(k.left) || this.keys.consume(k.right)) { this.rollTeam(pick); pick.ready = false; changed = true; }
    return changed;
  }

  showMenu() {
    this.teamMatch = null;
    for (const p of this.picks) p.ready = false;
    if (this.online) { this.online.lock = null; this.sendPick(); }
    this.refreshMenu();
    this.setOverlay('menu');
    this.startDemo();
  }

  setOverlay(name) {
    for (const id of ['menu', 'pause', 'over', 'online', 'between', 'tweaks']) $(`#${id}`).hidden = id !== name;
    document.body.classList.toggle('is-online', !!this.online);
    $('#hud').hidden = name === 'menu' || name === 'online' || name === 'tweaks';
  }

  // ---------------------------------------------------------------- config tweaks

  setupEditor() {
    this.editor = new ConfigEditor({ root: $('#tweaks'), readJson: browserReadJson, ships: this.config.ships, onClose: () => this.showMenu() });
    $('#btn-tweaks').addEventListener('click', () => this.openEditor());
    this.refreshTweaksNote();
  }

  /**
   * Switch the game rules and ships (online guests play with the host's tweaks).
   * The renderer is rebuilt on a fresh canvas because arena, planet and backdrop come from the game config.
   */
  useGameConfig({ game, ships, teams }) {
    if (game === this.config.game && ships === this.config.ships && teams === this.config.teams) return;
    this.config = { ...this.config, game, ships, teams };
    PLAYER_COLORS = game.render?.playerColors ?? ['#4fd1ff', '#ff7a59'];
    this.renderer.dispose();
    const old = $('#view');
    const canvas = old.cloneNode(false);
    old.replaceWith(canvas);
    this.renderer = new Renderer(canvas, game);
    this.world = null;
    for (const p of this.picks) {
      if (p.ship !== RANDOM_SHIP && !this.shipById(p.ship)) p.ship = ships[0].id;
      // Teams are drawn from these ships under these budget rules, so draw again if they no longer fit.
      const budget = Math.max(teams.minBudget, Math.min(teams.maxBudget, p.budget));
      if (budget !== p.budget || !p.team?.every((id) => this.shipById(id))) { p.budget = budget; this.rollTeam(p); }
    }
    this.buildMenu();
    this.buildHud();
  }

  openEditor() {
    this.setOverlay('tweaks');
    this.editor.open();
  }

  // ---------------------------------------------------------------- matches

  shipById(id) { return this.config.ships.find((s) => s.id === id); }

  /** The duel picker's choices, top to bottom: Random, then every ship. */
  duelChoices() { return [RANDOM_SHIP, ...this.config.ships.map((s) => s.id)]; }

  /** A duel pick as a real ship id: Random draws a ship anew each time it is asked. */
  resolveShip(id) {
    if (id !== RANDOM_SHIP) return id;
    const ships = this.config.ships;
    return ships[Math.floor(Math.random() * ships.length)].id;
  }

  newWorld(shipCfgs, humans, seed, start = {}) {
    this.renderer.reset();
    this.world = new World(this.config.game, shipCfgs, { seed, crew: start.crew, energy: start.energy });
    this.renderer.setTheme(this.world.theme);
    this.sound.reset();
    this.world.onEvent = (ev, world) => {
      if (ev.type === 'over' && this.state !== 'playing') return; // no fanfare for the menu demo
      this.sound.onEvent(ev, world);
    };
    this.controllers = this.world.ships.map((s, i) => (humans[i] ? { human: i } : { ai: new AIPilot(this.world, s) }));
    this.acc = 0;
    this.renderer.updateCamera(this.world, 0, true);
  }

  /** AI vs AI battle playing behind the menu. */
  startDemo() {
    this.state = 'menu';
    const ships = this.config.ships;
    const pick = () => ships[Math.floor(Math.random() * ships.length)];
    this.newWorld([pick(), pick()], [false, false]);
  }

  /** Start a match from the menu picks, or from explicit ship ids (e.g. for replays: same seed, same fight). */
  startMatch({ ships, teams, humans, seed } = {}) {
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
    this.newWorld(this.picks.map((p) => this.shipById(this.resolveShip(p.ship))), this.picks.map((p) => p.human), seed);
    this.beginPlaying();
  }

  beginPlaying() {
    this.state = 'playing';
    this.setOverlay(null);
    $('#pause').hidden = true;
    this.setupHud();
    this.keys.clearPressed();
  }

  /** The next duel of a team battle: the two teams' current ships, with whatever crew they carry. */
  startDuel() {
    const tm = this.teamMatch;
    const { ids, crew, energy } = tm.nextDuel();
    const n = tm.duels.length;
    // A replayed battle (fixed seed) replays every duel the same way.
    const seed = this.teamSeed == null ? undefined : (this.teamSeed + n * 7919) >>> 0;
    this.newWorld(ids.map((id) => this.shipById(id)), this.picks.map((p) => p.human), seed, { crew, energy });
    this.beginPlaying();
  }

  /** A duel of a team battle ended: record it and show the standings, or the final result. */
  endDuel(result) {
    const tm = this.teamMatch;
    const duel = tm.record(result);
    if (tm.over) { this.showResult(); return; }
    this.state = 'between';
    this.betweenTimer = this.config.teams.intermissionSeconds;
    const title = $('#between h1');
    const names = duel.ships.map((id) => this.shipById(id).name);
    if (duel.winner < 0) {
      title.textContent = 'Both ships destroyed';
      title.style.color = '';
      $('#between .sub').textContent = `${names[0]} and ${names[1]} are gone.`;
    } else {
      title.textContent = `${this.playerName(duel.winner)} won the duel`;
      title.style.color = PLAYER_COLORS[duel.winner];
      const c = duel.crew[duel.winner];
      $('#between .sub').textContent = `${names[duel.winner]} survives with ${c} crew${this.config.teams.survivorKeepsCrew === false ? ' and is repaired' : ''}. ${names[1 - duel.winner]} is lost.`;
    }
    const next = tm.nextDuel().ids.map((id) => this.shipById(id).name);
    $('#between .next').innerHTML = `Next: <b style="color:${esc(PLAYER_COLORS[0])}">${esc(next[0])}</b> vs <b style="color:${esc(PLAYER_COLORS[1])}">${esc(next[1])}</b>`;
    $('#between .teams').innerHTML = this.teamsHtml();
    if (this.online) this.online.next = { me: false, them: this.online.next?.them ?? false };
    this.refreshBetween();
    this.setOverlay('between');
    $('#hud').hidden = false;
  }

  /** Enter / Next battle, or the intermission running out. */
  nextDuelPressed() {
    if (this.state !== 'between') return;
    if (this.online) { this.sendNextReady(); return; }
    this.startDuel();
  }

  refreshBetween() {
    const o = this.online;
    $('#between .net').textContent = !o ? '' : o.next?.me ? 'Waiting for your opponent...' : o.next?.them ? 'Your opponent is ready.' : '';
    const left = Math.max(0, Math.ceil(this.betweenTimer));
    $('#btn-next').innerHTML = `Next battle <small>(Enter${o?.next?.me ? '' : `, ${left}s`})</small>`;
  }

  playerName(p) {
    if (!this.online) return `Player ${p + 1}`;
    return p === this.online.me ? 'You' : 'Your opponent';
  }

  /** Both teams as two lists: lost ships struck out, the ship in the fight highlighted with its crew. */
  teamsHtml() {
    const tm = this.teamMatch;
    if (!tm) return '';
    return tm.teams.map((team, p) => {
      const items = team.map((e, i) => {
        const s = this.shipById(e.id);
        const cls = e.lost ? 'lost' : i === tm.next[p] ? 'current' : '';
        const crew = !e.lost && e.crew != null ? ` <span class="crew">${esc(e.crew)}/${esc(s.crewMax ?? s.crew)} crew</span>` : '';
        return `<li class="${cls}" data-tip-ship="${esc(s.id)}">${esc(s.name)}${crew}</li>`;
      }).join('');
      const who = this.online ? (p === this.online.me ? 'Your team' : 'Their team') : `Player ${p + 1}`;
      return `<div class="side" style="--pc:${esc(PLAYER_COLORS[p])}"><h3>${esc(who)} &middot; ${esc(tm.remaining(p))} left</h3><ol>${items}</ol></div>`;
    }).join('');
  }

  togglePause() {
    if (this.online) {
      // An online match can't stop for one player: Esc only shows the leave button.
      const box = $('#pause');
      if (box.hidden && this.state === 'playing') box.hidden = false;
      else box.hidden = true;
      return;
    }
    if (this.state === 'playing') { this.state = 'paused'; this.setOverlay('pause'); $('#hud').hidden = false; this.sound.reset(); }
    else if (this.state === 'paused') { this.state = 'playing'; this.setOverlay(null); this.last = performance.now(); }
  }

  showResult() {
    this.state = 'over';
    if (this.teamMatch) { this.showTeamResult(); return; }
    $('#over .teams').innerHTML = '';
    const w = this.world.winner;
    const title = $('#over h1');
    if (w < 0) {
      title.textContent = 'Mutual destruction';
      title.style.color = '';
    } else {
      title.textContent = !this.online ? `Player ${w + 1} wins!` : w === this.online.me ? 'You win!' : 'You lose';
      title.style.color = PLAYER_COLORS[w];
    }
    $('#over .sub').textContent = w < 0 ? 'Nobody made it home.' : `${this.world.ships[w].cfg.name} with ${this.world.ships[w].crew} crew left`;
    this.setOverlay('over');
    $('#hud').hidden = false;
    this.refreshOnlineOver();
  }

  showTeamResult() {
    const tm = this.teamMatch;
    const w = tm.winner;
    const title = $('#over h1');
    if (w < 0) {
      title.textContent = 'Both teams destroyed';
      title.style.color = '';
      $('#over .sub').textContent = 'The last two ships took each other out.';
    } else {
      title.textContent = !this.online ? `Player ${w + 1}'s team wins!` : w === this.online.me ? 'Your team wins!' : 'Your team lost';
      title.style.color = PLAYER_COLORS[w];
      const left = tm.teams[w].filter((e) => !e.lost);
      const lead = left[0], s = this.shipById(lead.id);
      const more = left.length - 1;
      $('#over .sub').textContent = `${s.name}${lead.crew != null ? ` with ${lead.crew} crew` : ''}${more ? ` and ${more} more ship${more === 1 ? '' : 's'}` : ''} left, after ${tm.duels.length} duel${tm.duels.length === 1 ? '' : 's'}.`;
    }
    $('#over .teams').innerHTML = this.teamsHtml();
    this.setOverlay('over');
    $('#hud').hidden = false;
    this.refreshOnlineOver();
  }

  /** Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. */
  setupSoundToggle() {
    const btn = $('#sound-toggle');
    if (this.sound.status === 'off') return;
    const muteKey = this.config.controls.mute;
    const key = muteKey ? keyLabel(muteKey) : null;
    if (key) $('#menu .hint.main').insertAdjacentHTML('beforeend', ` <b>${esc(key)}</b> toggles sound.`);
    btn.hidden = false;
    btn.addEventListener('keydown', (e) => e.preventDefault()); // keys belong to the game
    btn.addEventListener('click', () => { this.sound.unlock(); if (this.sound.ready || this.sound.muted) this.sound.toggleMute(); btn.blur(); });
    const refresh = () => {
      const st = this.sound.status;
      btn.className = st;
      btn.querySelector('.label').textContent = {
        muted: `Muted${key ? ` (${key})` : ''}`,
        locked: 'Press any key for sound',
        on: '',
      }[st] ?? '';
      btn.title = st === 'muted' ? 'Sound is muted: click to unmute' : 'Click to mute';
    };
    this.sound.onChange = refresh;
    refresh();
  }

  // ---------------------------------------------------------------- HUD

  buildHud() {
    $('#hud').innerHTML = [0, 1].map((i) => `
      <div class="panel p${i}" style="--pc:${esc(PLAYER_COLORS[i])}">
        <div class="title"><span class="who">P${i + 1}</span> <span class="ship"></span></div>
        <div class="bar crew"><div class="fill"></div><span class="label"></span></div>
        <div class="bar energy"><div class="fill"></div><span class="label"></span></div>
        <div class="roster"></div>
      </div>`).join('');
  }

  setupHud() {
    this.world.ships.forEach((s, i) => {
      const p = $(`#hud .p${i}`);
      const tag = this.controllers[i].ai ? ' (CPU)' : this.online ? (i === this.online.me ? ' (you)' : ' (online)') : '';
      p.querySelector('.ship').textContent = `${s.cfg.name}${tag}`;
      // Team battles: the whole team, so you can see what is still to come.
      const tm = this.teamMatch;
      p.querySelector('.roster').innerHTML = !tm ? '' : tm.teams[i].map((e, j) => {
        const cls = e.lost ? 'lost' : j === tm.next[i] ? 'current' : '';
        return `<span class="${cls}" title="${esc(this.shipById(e.id).name)}">${esc(shortName(this.shipById(e.id).name))}</span>`;
      }).join('');
    });
  }

  updateHud() {
    if (!this.world || this.state === 'menu') return;
    this.world.ships.forEach((s, i) => {
      const p = $(`#hud .p${i}`);
      if (!p) return;
      const crew = p.querySelector('.crew'), en = p.querySelector('.energy');
      crew.querySelector('.fill').style.width = `${(100 * s.crew) / s.cfg.crew}%`;
      crew.querySelector('.label').textContent = `Crew ${s.crew}`;
      en.querySelector('.fill').style.width = `${(100 * s.energy) / s.cfg.energy.max}%`;
      en.querySelector('.label').textContent = `Energy ${Math.floor(s.energy)}`;
      p.classList.toggle('dead', !s.alive);
    });
  }

  // ---------------------------------------------------------------- loop

  frame(now) {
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

  tick(dt) {
    // The config editor owns the keyboard (it closes itself on Esc).
    if (this.editor.isOpen) {
      if (this.keys.consume(this.config.controls.pause) || this.keys.consume('Escape')) this.editor.close();
      this.keys.clearPressed();
    }
    if (!$('#online').hidden) {
      // The host / join dialog owns the keyboard: Esc closes it, nothing else reaches the picker.
      if (this.keys.consume(this.config.controls.pause)) this.leaveOnline();
      this.keys.clearPressed();
    }
    if (this.keys.consume(this.config.controls.pause)) {
      if (this.state === 'playing' || this.state === 'paused') this.togglePause();
      else if (this.state === 'over') this.showMenu();
      else if (this.state === 'between') (this.online ? this.leaveOnline() : this.showMenu());
    }
    if (this.keys.consume('Enter')) {
      if (this.state === 'menu' || this.state === 'over') this.startMatch();
      else if (this.state === 'between') this.nextDuelPressed();
    }
    const modeKey = this.config.controls.mode;
    if (modeKey && this.keys.consume(modeKey) && this.state === 'menu') this.setMode(this.mode === 'team' ? 'duel' : 'team');
    if (this.state === 'between') {
      this.betweenTimer -= dt;
      if (this.betweenTimer <= 0 && !this.online?.next?.me) this.nextDuelPressed();
      this.refreshBetween();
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
        const inputs = lock ? [] : this.controllers.map((c) => (c.ai ? c.ai.update() : this.keys.player(c.human)));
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

    if (this.rendering !== false) this.renderer.render(this.world, running ? dt : 0);
    this.sound.setAmbient(this.state === 'menu');
    if (running) {
      const v = this.renderer.view;
      this.sound.update(this.world, v && { x: v.x, width: v.h * (this.renderer.aspect ?? 16 / 9) });
    }
    this.updateHud();
    this.updateNetInfo();
  }

  // ---------------------------------------------------------------- online

  setupOnlineUi() {
    $('#btn-online').addEventListener('click', () => this.openOnline());
    $('#btn-host').addEventListener('click', () => this.hostOnline());
    $('#online-join').addEventListener('submit', (e) => { e.preventDefault(); this.joinOnline($('#join-code').value); });
    $('#btn-online-cancel').addEventListener('click', () => this.leaveOnline());
    $('#btn-copy-link').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('#invite-link').value); this.netStatus('Link copied.'); }
      catch { $('#invite-link').select(); }
    });
    $('#btn-leave').addEventListener('click', () => this.leaveOnline());
    // Typing a room code must not drive the ship picker behind the dialog.
    $('#join-code').addEventListener('keydown', (e) => e.stopPropagation());
  }

  /** Show the host / join dialog (optionally joining a code straight away). */
  openOnline(code) {
    this.leaveOnline({ quiet: true });
    this.setOverlay('online');
    $('#online .choose').hidden = false;
    $('#online .hosting').hidden = true;
    this.netStatus('');
    if (code) { $('#join-code').value = code; this.joinOnline(code); }
  }

  netStatus(text, isError = false) {
    const el = $('#online .status');
    el.textContent = text;
    el.classList.toggle('error', isError);
  }

  async hostOnline() {
    const link = this.newLink();
    this.netStatus('Contacting the matchmaking server...');
    try {
      const code = await link.host(() => this.onlineConnected(link, 0, code));
      if (this.pendingLink !== link) return;
      $('#online .choose').hidden = true;
      $('#online .hosting').hidden = false;
      $('#room-code').textContent = code;
      const url = new URL(location.href);
      url.search = `?join=${code}`;
      url.hash = '';
      $('#invite-link').value = url.href;
      this.netStatus('Waiting for your opponent to join...');
    } catch (err) {
      this.linkFailed(link, err);
    }
  }

  async joinOnline(raw) {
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

  linkFailed(link, err) {
    if (this.pendingLink !== link) return;
    console.error(err);
    link.close();
    this.pendingLink = null;
    const msg = err?.type === 'browser-incompatible' ? 'This browser cannot do peer-to-peer connections.'
      : /Failed to fetch|import/i.test(String(err?.message)) ? 'Could not load the online play library. Are you online?'
        : String(err?.message ?? err);
    this.netStatus(msg, true);
  }

  /** Both browsers are connected: say hello, then go to the shared ship picker. */
  onlineConnected(link, me, code) {
    this.pendingLink = null;
    const { game, ships } = this.config;
    const { teams } = this.config;
    this.online = { link, me, code, lock: null, rtt: null, heard: performance.now(), stalled: 0, configHash: hashText(JSON.stringify({ game, ships, teams })) };
    link.onMessage = (msg) => this.onNetMessage(msg);
    link.onClose = () => this.leaveOnline({ reason: 'Your opponent left the game.' });
    link.send({ type: 'hello', v: PROTOCOL_VERSION, config: this.online.configHash });
    this.refreshTweaksNote();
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

  onNetMessage(msg) {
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
        this.refreshMenu();
        this.refreshOnlineOver();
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
        const limits = this.world.ships.map((s) => ({ crewMax: s.crewMax, energyMax: s.cfg.energy.max }));
        const result = checkDuelResult(msg, limits);
        if (result) this.onlineDuelOver(result);
        break;
      }
      case 'next':
        o.next = { me: o.next?.me ?? false, them: true };
        this.refreshBetween();
        this.maybeNextOnlineDuel();
        break;
      case 'bye': this.leaveOnline({ reason: 'Your opponent left the game.' }); break;
      default: break;
    }
  }

  /** Guest: load the game with the host's tweaks (on top of this site's files) and play with that. */
  async useHostTweaks({ files, configVersion, config }) {
    const o = this.online;
    let loaded;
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
    const hash = loaded && hashText(JSON.stringify({ game: loaded.game, ships: loaded.ships, teams: loaded.teams }));
    if (!loaded || hash !== config) {
      this.leaveOnline({ reason: !loaded ? 'Your opponent\'s config tweaks could not be used, so you left their game.' : 'You and your opponent are running different versions of the game (or of its config files). Both reload the page and try again.' });
      return;
    }
    this.useGameConfig(loaded);
    o.configHash = hash;
    o.hostTweaks = Object.keys(files).length;
    this.refreshTweaksNote();
    this.showMenu();
  }

  refreshTweaksNote() {
    const { tweaked, tweaksOff, saved } = this.tweaks;
    const note = $('#tweaks-note');
    const o = this.online;
    if (o?.hostTweaks) note.textContent = 'Playing with the host\'s config tweaks for this game.';
    else if (o && o.me === 1 && this.config.game !== this.ownConfig.game) note.textContent = 'Playing with the host\'s config (no tweaks).';
    else if (tweaksOff && saved) note.textContent = 'Your config tweaks are off for this visit.';
    else if (tweaked) note.textContent = `Playing with your config tweaks (${tweaked} file${tweaked === 1 ? '' : 's'}).`;
    else note.textContent = '';
    note.hidden = !note.textContent;
  }

  onlineMenuKeys(pick) {
    const { ships, controls } = this.config;
    let changed = false;
    for (const k of controls.players) {
      if (this.mode === 'team') changed = this.teamPickKeys(pick, k) || changed;
      else {
        const ids = this.duelChoices(), idx = ids.indexOf(pick.ship);
        const move = (d) => { pick.ship = ids[(idx + d + ids.length) % ids.length]; pick.ready = false; changed = true; };
        if (this.keys.consume(k.thrust) || this.keys.consume(k.left)) move(-1);
        if ((k.down && this.keys.consume(k.down)) || this.keys.consume(k.right)) move(1);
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

  setOnlineReady() {
    const p = this.picks[this.online.me];
    p.ready = true;
    this.sendPick();
    this.refreshMenu();
    this.refreshOnlineOver();
    this.maybeStartOnline();
  }

  /** Host: once both players are ready, pick a seed and start the same match on both screens. */
  maybeStartOnline() {
    const o = this.online;
    if (!o || o.me !== 0 || !this.picks.every((p) => p.ready)) return;
    // Both teams must fit their budgets (the guest's was checked as it arrived; this catches a config change since).
    if (this.mode === 'team' && !this.picks.every((p) => p.team && teamFits(p.team, p.budget, this.config.ships, this.config.teams))) return;
    const start = {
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
  checkStart(msg) {
    const isShip = (id) => !!this.shipById(id);
    const ships = checkTeam(msg.ships, isShip, 2);
    if (!ships || ships.length !== 2) return null;
    if (!Number.isInteger(msg.seed) || msg.seed < 0 || msg.seed > 0xffffffff) return null;
    if (!Number.isInteger(msg.delayTicks) || msg.delayTicks < 1 || msg.delayTicks > 600) return null;
    let teams = null;
    if (msg.mode === 'team') {
      teams = Array.isArray(msg.teams) && msg.teams.length === 2 ? msg.teams.map((t) => checkTeam(t, isShip)) : null;
      if (!teams || teams.some((t) => !t)) return null;
    }
    return { seed: msg.seed, mode: teams ? 'team' : 'duel', ships, teams, delayTicks: msg.delayTicks };
  }

  beginOnlineMatch({ seed, mode, ships, teams, delayTicks }) {
    const o = this.online;
    ships.forEach((id, i) => { if (this.picks[i].ship !== RANDOM_SHIP) this.picks[i].ship = id; this.picks[i].human = true; });
    for (const p of this.picks) p.ready = false;
    o.start = { seed, delayTicks };
    this.mode = mode === 'team' && teams ? 'team' : 'duel';
    if (this.mode === 'team') {
      teams.forEach((t, i) => { this.picks[i].team = t.slice(); });
      this.teamMatch = new TeamMatch(teams, this.config.teams);
      this.beginOnlineDuel();
      return;
    }
    this.teamMatch = null;
    this.newWorld(ships.map((id) => this.shipById(id)), [true, true], seed);
    this.beginLockstep();
  }

  /** Team battle online: the next duel, from the shared seed, on both screens. */
  beginOnlineDuel() {
    const o = this.online, tm = this.teamMatch;
    const { ids, crew, energy } = tm.nextDuel();
    o.next = null;
    o.duelSent = false;
    this.newWorld(ids.map((id) => this.shipById(id)), [true, true], (o.start.seed + tm.duels.length * 7919) >>> 0, { crew, energy });
    this.beginLockstep();
  }

  beginLockstep() {
    const o = this.online;
    const delayTicks = o.start.delayTicks;
    o.lock = new Lockstep({
      world: this.world,
      me: o.me,
      delayTicks,
      hashEvery: Math.round(this.config.net.hashCheckSeconds / this.world.dt),
      send: (m) => o.link.send(m),
    });
    o.stalled = 0;
    this.state = 'playing';
    this.setOverlay(null);
    $('#pause').hidden = true;
    this.setupHud();
    this.keys.clearPressed();
  }

  /** Online: either set of keys flies your ship. */
  localInput() {
    const a = this.keys.player(0), b = this.keys.player(1);
    return { thrust: a.thrust || b.thrust, left: a.left || b.left, right: a.right || b.right, primary: a.primary || b.primary, secondary: a.secondary || b.secondary };
  }

  stepOnline(lock, dt) {
    // Don't bank more than a quarter second while waiting, or we'd fast-forward in a burst.
    this.acc = Math.min(this.acc + dt, 0.25);
    let steps = 0, waiting = false;
    while (this.acc >= this.world.dt && steps < 30) {
      if (!lock.advance(this.localInput())) { waiting = true; break; }
      this.acc -= this.world.dt;
      steps++;
    }
    lock.flush();
    this.online.stalled = waiting && !steps ? this.online.stalled + dt : 0;
    if (!this.world.over) return;
    if (!this.teamMatch) { this.showResult(); return; }
    // Team battle: the host says how the duel ended (the guest's world could be a hair off).
    if (this.online.me === 0 && !this.online.duelSent) {
      this.online.duelSent = true;
      const r = TeamMatch.resultOf(this.world);
      this.online.link.send({ type: 'duel', k: this.teamMatch.duels.length, crew: r.crew, energy: r.energy });
      this.onlineDuelOver(r);
    }
  }

  onlineDuelOver({ crew, energy }) {
    this.online.lock = null; // this duel's lockstep is done; ships drift until the next one
    this.endDuel({ crew, energy });
  }

  /** Online between duels: say we're ready; the next duel starts once both are. */
  sendNextReady() {
    const o = this.online;
    if (o.next?.me) return;
    o.next = { me: true, them: o.next?.them ?? false };
    o.link.send({ type: 'next', k: this.teamMatch.duels.length });
    this.refreshBetween();
    this.maybeNextOnlineDuel();
  }

  maybeNextOnlineDuel() {
    const o = this.online;
    if (this.state !== 'between' || !o?.next?.me || !o.next.them) return;
    this.beginOnlineDuel();
  }

  refreshOnlineOver() {
    const el = $('#over .net');
    if (!this.online) { el.textContent = ''; return; }
    const [me, them] = [this.picks[this.online.me], this.picks[1 - this.online.me]];
    el.textContent = me.ready ? 'Waiting for your opponent...' : them.ready ? 'Your opponent wants a rematch.' : '';
  }

  updateNetInfo() {
    const el = $('#net-info');
    const o = this.online;
    el.hidden = !o;
    if (!o) return;
    const parts = [`Online${o.code ? ` · room ${o.code}` : ''}`];
    if (o.rtt != null) parts.push(`${Math.round(o.rtt)} ms`);
    if (o.lock?.resyncs) parts.push(`resynced ${o.lock.resyncs}×`);
    el.querySelector('.text').textContent = parts.join(' · ');
    $('#net-wait').hidden = !(this.state === 'playing' && o.stalled > this.config.net.waitingNoticeSeconds);
  }

  /** Close the connection and go back to local play. `reason` is shown if the other side caused it. */
  leaveOnline({ reason, quiet } = {}) {
    this.pendingLink?.close();
    this.pendingLink = null;
    clearInterval(this.pingTimer);
    const o = this.online;
    this.online = null;
    if (o) {
      o.link.send({ type: 'bye' });
      setTimeout(() => o.link.close(), 200);
    }
    $('#net-wait').hidden = true;
    // A guest who played with the host's config goes back to their own.
    if (this.config.game !== this.ownConfig.game) { this.useGameConfig(this.ownConfig); if (quiet) this.startDemo(); }
    this.refreshTweaksNote();
    if (quiet) return;
    this.picks[1].human = false;
    this.showMenu();
    if (reason) this.toast(reason);
  }

  toast(text, ms = 6000) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
}

// What each ability type's stat sheet shows: [field, label, unit]. Zero / false values are left out.
const ABILITY_STATS = {
  projectile: [['damage', 'Damage'], ['count', 'Shots'], ['speed', 'Speed'], ['lifetime', 'Lifetime', 's'], ['homing', 'Homing'], ['gravity', 'Falls in gravity'], ['pierces', 'Pierces'], ['bounces', 'Bounces']],
  beam: [['damage', 'Damage'], ['range', 'Range'], ['chargeTime', 'Charge', 's'], ['sweepArc', 'Sweep', '°'], ['pierces', 'Pierces'], ['crewStolen', 'Crew stolen'], ['energyDrain', 'Drains energy'], ['autoAim', 'Aims itself']],
  channel: [['drainPerSecond', 'Drain', '/s'], ['range', 'Range'], ['damagePerSecond', 'Damage', '/s'], ['pullForce', 'Pull'], ['drag', 'Drag']],
  shield: [['duration', 'Duration', 's']],
  blink: [['distance', 'Distance'], ['invulnerableTime', 'Invulnerable', 's'], ['pathDamage', 'Damage on the way']],
  teleport: [['spoolTime', 'Spool-up', 's'], ['destination', 'Lands']],
  rewind: [['seconds', 'Rewinds', 's'], ['invulnerableTime', 'Invulnerable', 's']],
  summon: [['drone', 'Drone'], ['count', 'Per launch'], ['maxActive', 'Max out'], ['droneCrew', 'Drone crew'], ['damage', 'Damage'], ['droneLifetime', 'Lifetime', 's'], ['crewFromShip', 'Crewed from ship']],
  buff: [['duration', 'Duration', 's'], ['thrustMultiplier', 'Thrust ×'], ['maxSpeedMultiplier', 'Top speed ×'], ['ramDamage', 'Ram damage'], ['evadeChance', 'Evade chance'], ['ignoreGravity', 'Ignores gravity'], ['zeroVelocity', 'Stops dead']],
  area: [['radius', 'Radius'], ['push', 'Push'], ['destroysEnergyProjectiles', 'Wipes energy shots'], ['subvert', 'Turns enemy shots and drones']],
  cloak: [['duration', 'Duration', 's'], ['firstShotMultiplier', 'First shot ×']],
  maneuver: [['rotate', 'Turns', '°'], ['velocity', 'Velocity']],
  transform: [['turnMultiplier', 'Turn ×'], ['thrustMultiplier', 'Thrust ×'], ['maxSpeedMultiplier', 'Top speed ×'], ['damageMultiplier', 'Damage ×']],
  improbability: [],
};

const STATUS_WORDS = { invert: 'Swaps their left/right', freeze: 'Locks their helm', shutdown: 'Shuts them down' };
const IMPROBABLE_WORDS = { swap: 'swap places', petunias: 'turn shots to petunias', whale: 'summon a whale', tea: 'refill (tea)', spin: 'spin them round', jump: 'jump away' };

/** A ship's row in the duel picker and the team lists: the same card in both modes. */
function shipCardHtml(s) {
  return `
    <div class="row"><span class="name">${esc(s.name)}${s.role ? ` <span class="role">${esc(s.role)}</span>` : ''}</span><span class="score" title="Balance score">${esc(s.score)}</span></div>
    <div class="stats">Crew ${esc(s.crew)} &middot; Energy ${esc(s.energy.max)} (+${esc(s.energy.regenPerSecond)}/s) &middot; Turn ${esc(s.turnRate)}&deg;/s &middot; Thrust ${esc(s.thrust)}</div>
    <div class="abilities">${esc(s.primary?.name ?? '-')} &middot; ${esc(s.secondary?.name ?? '-')}</div>`;
}

/** The duel picker's Random card, shaped like a ship card. */
function randomCardHtml() {
  return `
    <div class="row"><span class="name">Random <span class="role">surprise me</span></span><span class="score" title="Balance score">?</span></div>
    <div class="stats">A different ship is drawn for every fight, rematches too</div>
    <div class="abilities">? &middot; ?</div>`;
}

/** The full stat sheet of a ship, for the team-battle hover card. */
function shipSheetHtml(s) {
  const fmt = (v, unit = '') => (v === true ? 'yes' : `${typeof v === 'number' ? +v.toFixed(2) : esc(v)}${esc(unit)}`);
  const row = (label, v, unit) => `<div><span>${esc(label)}</span><b>${fmt(v, unit)}</b></div>`;
  const ability = (slot, ab) => {
    if (!ab) return '';
    const rows = [row('Energy', ab.energyCost)];
    for (const [k, label, unit] of ABILITY_STATS[ab.type] ?? []) {
      const v = ab[k];
      if (v === undefined || v === false || v === 0 || (k.endsWith('Multiplier') && v === 1)) continue;
      rows.push(row(label, v, unit));
    }
    if (ab.burst) rows.push(row('Bursts into', `${ab.burst.count} × ${ab.burst.damage} dmg`)); // fmt escapes it
    // Third-wave extras that are objects, written out in words.
    if (ab.status) rows.push(row(STATUS_WORDS[ab.status.kind] ?? ab.status.kind, ab.status.duration, 's'));
    if (ab.corrode) rows.push(row('Corrodes', `${ab.corrode.ticks} × ${ab.corrode.damage}`));
    if (ab.explode) rows.push(row('Blast', `${ab.explode.damage} dmg, ${ab.explode.radius} wide${ab.explode.hurtsOwner ? ', hurts you too' : ''}`));
    if (ab.explode?.chain) rows.push(row('Rocks in it', 'blow up too'));
    if (ab.spawnAt === 'enemy') rows.push(row('Beamed in within', ab.range));
    if (ab.zone) rows.push(row('Leaves a storm', `${ab.zone.damagePerSecond}/s for ${ab.zone.duration}s`));
    if (ab.orbit) rows.push(row('Circles until', `enemy within ${ab.orbit.strikeRange}`));
    if (ab.returns) rows.push(row('Comes back', `refunds ${ab.returns.refund}`));
    if (ab.holdCharge) rows.push(row('Hold to charge', `up to ×${ab.holdCharge.maxMultiplier} in ${ab.holdCharge.maxTime}s`));
    if (ab.chain) rows.push(row('Arcs on', `${ab.chain.jumps} times`));
    if (ab.trail) rows.push(row('Wall', `${ab.trail.damage} dmg, lasts ${ab.trail.duration}s`));
    if (ab.type === 'summon' && ab.crewPerSecond && ab.drone === 'boarder') rows.push(row('Boarders kill', ab.crewPerSecond, '/s'));
    if (ab.type === 'transform') rows.push(row('Modes', ab.modes.join(' / ')));
    if (ab.type === 'improbability') rows.push(row('Might', ab.effects.map((e) => IMPROBABLE_WORDS[e.kind] ?? e.kind).join(', ')));
    return `<h4>${slot}: ${esc(ab.name ?? ab.type)} <small>${esc(ab.type)}</small></h4><div class="grid">${rows.join('')}</div>`;
  };
  return `
    <h3>${esc(s.name)} <span class="score">${esc(s.score)}</span></h3>
    <p class="role">${esc([s.role, s.inspiration].filter(Boolean).join(' · '))}</p>
    ${s.description ? `<p class="desc">${esc(s.description)}</p>` : ''}
    <div class="grid">
      ${row('Crew', s.crewMax ?? s.crew)}${row('Energy', s.energy.max)}
      ${row('Regen', s.energy.regenPerSecond, '/s')}${row('Turn', s.turnRate, '°/s')}
      ${row('Thrust', s.thrust)}${row('Top speed', s.maxSpeed)}
      ${row('Mass', s.mass)}${row('Size', s.radius)}
    </div>
    ${ability('Primary', s.primary)}${ability('Special', s.secondary)}`;
}

/** First word of a ship name, for the HUD's compact team list ("Talon Interceptor" -> "Talon"). */
function shortName(name) {
  return String(name).split(/\s+/)[0];
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

boot();
