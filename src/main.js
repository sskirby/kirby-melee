// Browser entry point: loads config, runs the menu, matches, HUD and game loop.

import { loadConfig, browserReadJson } from './config.js';
import { World } from './sim.js';
import { AIPilot } from './ai.js';
import { Renderer } from './render.js';
import { Keyboard, keyLabel } from './input.js';
import { Sound } from './audio.js';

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
    $('#btn-quit').addEventListener('click', () => this.showMenu());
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
        <h2>Player ${i + 1}</h2>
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
        li.addEventListener('click', () => { pick.ship = s.id; this.refreshMenu(); });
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
      const k = controls.players[i];
      const idx = ships.findIndex((s) => s.id === pick.ship);
      const move = (d) => { pick.ship = ships[(idx + d + ships.length) % ships.length].id; pick.ready = false; changed = true; };
      if (this.keys.consume(k.thrust) || this.keys.consume(k.left)) move(-1);
      if ((k.down && this.keys.consume(k.down)) || this.keys.consume(k.right)) move(1);
      if (this.keys.consume(k.secondary)) { pick.human = !pick.human; pick.ready = false; changed = true; }
      if (this.keys.consume(k.primary)) { pick.ready = !pick.ready; changed = true; }
    });
    if (changed) this.refreshMenu();
    // Start once every human is ready (computer players are always ready), and at least one human pressed ready.
    const humans = this.picks.filter((p) => p.human);
    if (changed && humans.length && humans.every((p) => p.ready)) this.startMatch();
  }

  showMenu() {
    for (const p of this.picks) p.ready = false;
    this.refreshMenu();
    this.setOverlay('menu');
    this.startDemo();
  }

  setOverlay(name) {
    for (const id of ['menu', 'pause', 'over']) $(`#${id}`).hidden = id !== name;
    $('#hud').hidden = name === 'menu';
  }

  // ---------------------------------------------------------------- matches

  shipById(id) { return this.config.ships.find((s) => s.id === id); }

  newWorld(shipCfgs, humans, seed) {
    this.renderer.reset();
    this.world = new World(this.config.game, shipCfgs, { seed });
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
    if (ships) this.picks = ships.map((id, i) => ({ ship: id, human: humans?.[i] ?? false }));
    for (const p of this.picks) p.ready = false;
    this.newWorld(this.picks.map((p) => this.shipById(p.ship)), this.picks.map((p) => p.human), seed);
    this.state = 'playing';
    this.setOverlay(null);
    this.setupHud();
    this.keys.clearPressed();
  }

  togglePause() {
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
      title.textContent = `Player ${w + 1} wins!`;
      title.style.color = PLAYER_COLORS[w];
    }
    $('#over .sub').textContent = w < 0 ? 'Nobody made it home.' : `${this.world.ships[w].cfg.name} with ${this.world.ships[w].crew} crew left`;
    this.setOverlay('over');
    $('#hud').hidden = false;
  }

  /** Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. */
  setupSoundToggle() {
    const btn = $('#sound-toggle');
    if (this.sound.status === 'off') return;
    const muteKey = this.config.controls.mute;
    const key = muteKey ? keyLabel(muteKey) : null;
    if (key) $('#menu .hint').insertAdjacentHTML('beforeend', ` <b>${key}</b> toggles sound.`);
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
      p.querySelector('.ship').textContent = `${s.cfg.name}${this.controllers[i].ai ? ' (CPU)' : ''}`;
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
    if (running && this.world) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= this.world.dt && steps++ < 30) {
        const inputs = this.controllers.map((c) => (c.ai ? c.ai.update() : this.keys.player(c.human)));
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
  }
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

boot();
