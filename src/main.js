// Browser entry point: loads config, runs the menu, matches, HUD and game loop.

import { loadConfig, browserReadJson } from './config.js';
import { World } from './sim.js';
import { AIPilot } from './ai.js';
import { Renderer } from './render.js';
import { Keyboard, keyLabel } from './input.js';
import { Sound } from './audio.js';
import { NetLink, Lockstep, PROTOCOL_VERSION, hashText } from './net.js';

const $ = (sel) => document.querySelector(sel);

let PLAYER_COLORS = ['#4fd1ff', '#ff7a59'];

async function boot() {
  let config;
  try {
    config = await loadConfig(browserReadJson);
  } catch (err) {
    showFatal(err);
    return;
  }
  const game = new Game(config);
  window.kirbyMelee = game; // handy for console tinkering and automated tests
  game.start();
  // A shared link (?join=CODE) drops straight into that online game.
  const join = new URLSearchParams(location.search).get('join');
  if (join) game.openOnline(join);
}

function showFatal(err) {
  console.error(err);
  const box = $('#fatal');
  box.hidden = false;
  box.querySelector('pre').textContent = String(err?.message ?? err);
  if (location.protocol === 'file:') {
    box.querySelector('pre').textContent += '\n\nBrowsers block loading JSON from file:// pages. Start a local web server instead, for example:\n  python3 -m http.server 8000\nthen open http://localhost:8000';
  }
}

class Game {
  constructor(config) {
    this.config = config;
    PLAYER_COLORS = config.game.render?.playerColors ?? PLAYER_COLORS;
    this.renderer = new Renderer($('#view'), config.game);
    this.keys = new Keyboard(config.controls);
    this.sound = new Sound(config.sound);
    this.state = 'menu'; // menu | playing | paused | over
    this.world = null;
    this.controllers = [];
    this.acc = 0;
    this.picks = [
      { ship: config.ships[0].id, human: true },
      { ship: (config.ships[1] ?? config.ships[0]).id, human: false },
    ];
    this.buildMenu();
    this.buildHud();
    this.setupSoundToggle();
    $('#btn-fight').addEventListener('click', () => this.startMatch());
    $('#btn-rematch').addEventListener('click', () => this.startMatch());
    // Enter on a focused button would also fire its click; let the key handler own Enter.
    document.querySelectorAll('button').forEach((b) => b.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); }));
    $('#btn-menu').addEventListener('click', () => this.showMenu());
    $('#btn-resume').addEventListener('click', () => this.togglePause());
    $('#btn-quit').addEventListener('click', () => (this.online ? this.leaveOnline() : this.showMenu()));
    this.setupOnlineUi();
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
        <p class="keys">Pick: <b>${keyLabel(k.thrust)}</b> up, <b>${keyLabel(k.down ?? k.right)}</b> down &middot; <b>${keyLabel(k.secondary)}</b> human/computer &middot; <b>${keyLabel(k.primary)}</b> ready</p>
        <p class="keys fly">In battle: ${keyLabel(k.left)} ${keyLabel(k.thrust)} ${keyLabel(k.right)} fly &middot; <b>${keyLabel(k.primary)}</b> primary &middot; <b>${keyLabel(k.secondary)}</b> special</p>
        <div class="ready">READY</div>
        <ul class="ships"></ul>`;
      const list = col.querySelector('.ships');
      for (const s of ships) {
        const li = document.createElement('li');
        li.dataset.id = s.id;
        li.innerHTML = `
          <div class="row"><span class="name">${esc(s.name)}${s.role ? ` <span class="role">${esc(s.role)}</span>` : ''}</span><span class="score" title="Balance score">${s.score}</span></div>
          <div class="stats">Crew ${s.crew} &middot; Energy ${s.energy.max} (+${s.energy.regenPerSecond}/s) &middot; Turn ${s.turnRate}&deg;/s &middot; Thrust ${s.thrust}</div>
          <div class="abilities">${esc(s.primary?.name ?? '-')} &middot; ${esc(s.secondary?.name ?? '-')}</div>`;
        li.title = [s.role, s.inspiration, s.description].filter(Boolean).join(' | ');
        li.addEventListener('click', () => {
          if (this.online && i !== this.online.me) return; // the other player picks their own ship
          pick.ship = s.id;
          if (this.online) { pick.ready = false; this.sendPick(); }
          this.refreshMenu();
        });
        list.appendChild(li);
      }
      col.querySelectorAll('.toggle button').forEach((b) => b.addEventListener('click', () => { pick.human = b.dataset.human === '1'; this.refreshMenu(); }));
      $('#players').appendChild(col);
    });
    this.refreshMenu();
  }

  refreshMenu() {
    document.querySelectorAll('#players .player').forEach((col, i) => {
      const pick = this.picks[i];
      col.querySelectorAll('.ships li').forEach((li) => li.classList.toggle('sel', li.dataset.id === pick.ship));
      col.querySelectorAll('.toggle button').forEach((b) => b.classList.toggle('sel', (b.dataset.human === '1') === pick.human));
      col.querySelector('.keys.fly').style.visibility = pick.human ? 'visible' : 'hidden';
      col.querySelector('h2 .who').textContent = !this.online ? '' : i === this.online.me ? ' (you)' : ' (online)';
      col.classList.toggle('remote', !!this.online && i !== this.online.me);
      col.classList.toggle('is-ready', !!pick.ready);
      const sel = col.querySelector('.ships li.sel');
      if (sel && this.state === 'menu') sel.scrollIntoView({ block: 'nearest' });
    });
  }

  /** Each player drives their own column of the picker with their own flight keys. */
  menuKeys() {
    const { ships, controls } = this.config;
    let changed = false;
    this.picks.forEach((pick, i) => {
      // Online, this browser drives only its own column, with either set of keys.
      if (this.online) { if (i === this.online.me) changed = this.onlineMenuKeys(pick) || changed; return; }
      const k = controls.players[i];
      const idx = ships.findIndex((s) => s.id === pick.ship);
      const move = (d) => { pick.ship = ships[(idx + d + ships.length) % ships.length].id; pick.ready = false; changed = true; };
      if (this.keys.consume(k.thrust) || this.keys.consume(k.left)) move(-1);
      if ((k.down && this.keys.consume(k.down)) || this.keys.consume(k.right)) move(1);
      if (this.keys.consume(k.secondary)) { pick.human = !pick.human; pick.ready = false; changed = true; }
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
    });
    if (changed) this.refreshMenu();
    if (this.online) { if (changed) this.sendPick(); return; }
    // Start once every human is ready (computer players are always ready), and at least one human pressed ready.
    const humans = this.picks.filter((p) => p.human);
    if (changed && humans.length && humans.every((p) => p.ready)) this.startMatch();
  }

  showMenu() {
    for (const p of this.picks) p.ready = false;
    if (this.online) { this.online.lock = null; this.sendPick(); }
    this.refreshMenu();
    this.setOverlay('menu');
    this.startDemo();
  }

  setOverlay(name) {
    for (const id of ['menu', 'pause', 'over', 'online']) $(`#${id}`).hidden = id !== name;
    document.body.classList.toggle('is-online', !!this.online);
    $('#hud').hidden = name === 'menu' || name === 'online';
  }

  // ---------------------------------------------------------------- matches

  shipById(id) { return this.config.ships.find((s) => s.id === id); }

  newWorld(shipCfgs, humans, seed) {
    this.renderer.reset();
    this.world = new World(this.config.game, shipCfgs, { seed });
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
  startMatch({ ships, humans, seed } = {}) {
    // Online, Fight / Rematch / Enter means "I'm ready"; the host starts once both are.
    if (this.online && !ships) { this.setOnlineReady(); return; }
    if (ships) this.picks = ships.map((id, i) => ({ ship: id, human: humans?.[i] ?? false }));
    for (const p of this.picks) p.ready = false;
    this.newWorld(this.picks.map((p) => this.shipById(p.ship)), this.picks.map((p) => p.human), seed);
    this.state = 'playing';
    this.setOverlay(null);
    this.setupHud();
    this.keys.clearPressed();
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

  /** Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. */
  setupSoundToggle() {
    const btn = $('#sound-toggle');
    if (this.sound.status === 'off') return;
    const muteKey = this.config.controls.mute;
    const key = muteKey ? keyLabel(muteKey) : null;
    if (key) $('#menu .hint.main').insertAdjacentHTML('beforeend', ` <b>${key}</b> toggles sound.`);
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
      <div class="panel p${i}" style="--pc:${PLAYER_COLORS[i]}">
        <div class="title"><span class="who">P${i + 1}</span> <span class="ship"></span></div>
        <div class="bar crew"><div class="fill"></div><span class="label"></span></div>
        <div class="bar energy"><div class="fill"></div><span class="label"></span></div>
      </div>`).join('');
  }

  setupHud() {
    this.world.ships.forEach((s, i) => {
      const p = $(`#hud .p${i}`);
      const tag = this.controllers[i].ai ? ' (CPU)' : this.online ? (i === this.online.me ? ' (you)' : ' (online)') : '';
      p.querySelector('.ship').textContent = `${s.cfg.name}${tag}`;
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

  tick(dt) {
    if (!$('#online').hidden) {
      // The host / join dialog owns the keyboard: Esc closes it, nothing else reaches the picker.
      if (this.keys.consume(this.config.controls.pause)) this.leaveOnline();
      this.keys.clearPressed();
    }
    if (this.keys.consume(this.config.controls.pause)) {
      if (this.state === 'playing' || this.state === 'paused') this.togglePause();
      else if (this.state === 'over') this.showMenu();
    }
    if (this.keys.consume('Enter')) {
      if (this.state === 'menu' || this.state === 'over') this.startMatch();
    }
    const muteKey = this.config.controls.mute;
    if (muteKey && this.keys.consume(muteKey)) this.sound.toggleMute();
    if (this.state === 'menu') this.menuKeys();
    this.keys.clearPressed();

    const running = this.state === 'playing' || this.state === 'menu' || this.state === 'over';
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
      if (this.world.over && this.state === 'playing') this.showResult();
      if (this.world.over && this.state === 'menu') this.startDemo();
    }

    this.renderer.render(this.world, running ? dt : 0);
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
    this.online = { link, me, code, lock: null, rtt: null, heard: performance.now(), stalled: 0, configHash: hashText(JSON.stringify({ game, ships })) };
    link.onMessage = (msg) => this.onNetMessage(msg);
    link.onClose = () => this.leaveOnline({ reason: 'Your opponent left the game.' });
    link.send({ type: 'hello', v: PROTOCOL_VERSION, config: this.online.configHash });
    // Host is always player 1 (left column), the guest player 2.
    this.picks.forEach((p) => { p.human = true; p.ready = false; });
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
        if (msg.v !== PROTOCOL_VERSION || msg.config !== o.configHash) {
          this.leaveOnline({ reason: 'You and your opponent are running different versions of the game (or of its config files). Both reload the page and try again.' });
        }
        break;
      case 'ping': o.link.send({ type: 'pong', ts: msg.ts }); break;
      case 'pong': o.rtt = performance.now() - msg.ts; break;
      case 'pick': {
        const pick = this.picks[them];
        if (this.shipById(msg.ship)) pick.ship = msg.ship;
        pick.ready = !!msg.ready;
        this.refreshMenu();
        this.refreshOnlineOver();
        this.maybeStartOnline();
        break;
      }
      case 'start': if (o.me === 1) this.beginOnlineMatch(msg); break;
      case 'bye': this.leaveOnline({ reason: 'Your opponent left the game.' }); break;
      default: break;
    }
  }

  onlineMenuKeys(pick) {
    const { ships, controls } = this.config;
    let changed = false;
    for (const k of controls.players) {
      const idx = ships.findIndex((s) => s.id === pick.ship);
      const move = (d) => { pick.ship = ships[(idx + d + ships.length) % ships.length].id; pick.ready = false; changed = true; };
      if (this.keys.consume(k.thrust) || this.keys.consume(k.left)) move(-1);
      if ((k.down && this.keys.consume(k.down)) || this.keys.consume(k.right)) move(1);
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
      this.keys.consume(k.secondary); // no human/computer switch online
    }
    return changed;
  }

  sendPick() {
    if (!this.online) return;
    const p = this.picks[this.online.me];
    this.online.link.send({ type: 'pick', ship: p.ship, ready: !!p.ready });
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
    const start = {
      type: 'start',
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      ships: this.picks.map((p) => p.ship),
      delayTicks: Math.round(this.config.net.inputDelayMs / 1000 / this.config.game.physics.timestep),
    };
    o.link.send(start);
    this.beginOnlineMatch(start);
  }

  beginOnlineMatch({ seed, ships, delayTicks }) {
    const o = this.online;
    ships.forEach((id, i) => { this.picks[i].ship = id; this.picks[i].human = true; });
    for (const p of this.picks) p.ready = false;
    this.newWorld(ships.map((id) => this.shipById(id)), [true, true], seed);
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
    if (this.world.over) this.showResult();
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
    if (quiet) return;
    this.picks[1].human = false;
    this.showMenu();
    if (reason) this.toast(reason);
  }

  toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
  }
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

boot();
