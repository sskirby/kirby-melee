// Sound effects, synthesized on the fly with the Web Audio API from the
// recipes in config/sound.json. No audio files: every sound is an oscillator
// or noise burst with pitch, filter and volume envelopes, so mods can tweak or
// add sounds by editing JSON.

const DEFAULTS = {
  enabled: true, masterVolume: 0.5, menuVolume: 0.25, stereoWidth: 0.8,
  events: {}, sounds: {}, bumpMaxVolumeSpeed: 300,
  master: { lowpass: 7000, bassBoost: 4, compressor: true },
};

const MUTE_STORAGE_KEY = 'kirbyMelee.muted';

export class Sound {
  constructor(cfg = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.ctx = null;
    this.muted = readMuted();
    this.lastPlayed = new Map(); // sound name -> ctx time, for minInterval throttling
    this.loops = new Map();      // `${loopName}:${shipId}` -> running loop nodes
    this.listener = { x: 0, halfWidth: 1000 };
    this.ambient = false;        // true while the demo plays behind the menu
    this.onChange = null;        // called when muted/ready changes, for the on-screen indicator
    if (!this.cfg.enabled || typeof window === 'undefined') return;
    // Browsers only allow audio after a user gesture, so create/resume lazily.
    const unlock = () => this.unlock();
    window.addEventListener('keydown', unlock);
    window.addEventListener('pointerdown', unlock);
  }

  unlock() {
    if (!this.cfg.enabled) return;
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.masterChain(this.cfg.master ?? {}));
      this.noiseBuffer = makeNoise(this.ctx);
      this.applyVolume(true);
      this.ctx.addEventListener('statechange', () => {
        if (this.ready && !this.chimed) { this.chimed = true; this.play(this.cfg.events.unlock); }
        this.onChange?.();
      });
    }
    // Safari can also report "interrupted" (e.g. after another tab took the audio).
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
  }

  /** Master bus: soften harsh highs, add body, keep stacked explosions from clipping. */
  masterChain(m) {
    const ctx = this.ctx;
    let tail = ctx.destination;
    const chain = (node) => { node.connect(tail); tail = node; };
    if (m.compressor !== false) {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = -14; c.knee.value = 12; c.ratio.value = 4; c.attack.value = 0.003; c.release.value = 0.2;
      chain(c);
    }
    if (m.bassBoost) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'lowshelf'; shelf.frequency.value = 200; shelf.gain.value = m.bassBoost;
      chain(shelf);
    }
    if (m.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = m.lowpass; lp.Q.value = 0.5;
      chain(lp);
    }
    return tail;
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  /** "off" (disabled in config), "muted", "locked" (waiting for a key press or click) or "on". */
  get status() {
    if (!this.cfg.enabled) return 'off';
    if (this.muted) return 'muted';
    return this.ready ? 'on' : 'locked';
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem(MUTE_STORAGE_KEY, this.muted ? '1' : '0'); } catch { /* private mode */ }
    this.applyVolume();
    if (!this.muted) this.play(this.cfg.events.unlock);
    this.onChange?.();
    return this.muted;
  }

  /** Quieter while the AI demo plays behind the menu. */
  setAmbient(on) {
    if (this.ambient === on) return;
    this.ambient = on;
    this.applyVolume();
  }

  applyVolume(instant = false) {
    if (!this.master) return;
    const v = this.muted ? 0 : this.cfg.masterVolume * (this.ambient ? this.cfg.menuVolume : 1);
    const g = this.master.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    if (instant) g.value = v;
    else g.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Stop every running loop (new match, menu). */
  reset() {
    for (const key of [...this.loops.keys()]) this.stopLoop(key, true);
  }

  // ---------------------------------------------------------------- game hooks

  /** One simulation event (see World.emit). */
  onEvent(ev, world) {
    if (!this.ready || this.muted) return;
    const ev2sound = this.cfg.events;
    switch (ev.type) {
      case 'ability': {
        const ship = world.ships.find((s) => s.id === ev.id);
        const ab = ship?.cfg[ev.slot];
        if (!ab) return;
        this.play(this.abilitySound(ab), ship.x, ev);
        return;
      }
      case 'explosion': {
        // By what blew up ("explosion.ship", "explosion.asteroid"...), else plain "explosion".
        const key = `explosion.${ev.what}`;
        this.play(key in ev2sound ? ev2sound[key] : ev2sound.explosion, ev.x, ev);
        return;
      }
      case 'bump': {
        // Louder the harder things hit; rock-on-rock clacks are quieter still.
        const k = Math.min(1, (ev.speed ?? 0) / this.cfg.bumpMaxVolumeSpeed) * (ev.rocks ? 0.4 : 1);
        if (k > 0.05) this.play(ev2sound.bump, ev.x, { ...ev, intensity: k });
        return;
      }
      case 'beam': {
        // Sweeping beams emit a beam event every step; per-sound minInterval keeps that sane.
        const ship = world.ships.find((s) => s.id === ev.owner);
        const ab = ship && [ship.cfg.primary, ship.cfg.secondary].find((a) => a?.type === 'beam' && a.color === ev.color);
        if (ab && ab.sound !== undefined) { this.play(ab.sound, ev.x, ev); return; }
        this.play(ev2sound.beam, ev.x, ev);
        return;
      }
      default: {
        let x = ev.x;
        if (x === undefined && ev.id !== undefined) x = world.ships.find((s) => s.id === ev.id)?.x;
        this.play(ev2sound[ev.type], x, ev);
      }
    }
  }

  /** Sound for using an ability: its own "sound" field, else events "ability.<type>.<look>" or "ability.<type>". */
  abilitySound(ab) {
    if (ab.type === 'beam') return null; // the beam event itself makes the sound
    if (ab.sound !== undefined) return ab.sound;
    const map = this.cfg.events;
    const byLook = ab.look && map[`ability.${ab.type}.${ab.look}`];
    return byLook ?? map[`ability.${ab.type}`] ?? null;
  }

  /** Per-frame: continuous sounds (engines, tractor beams) and stereo listener. */
  update(world, view) {
    if (!this.ready || !world) return;
    if (view) this.listener = { x: view.x, halfWidth: Math.max(200, (view.width ?? world.W) / 2), wrap: world.W };
    const want = new Set();
    for (const s of world.ships) {
      if (!s.alive) continue;
      const hidden = s.cloak > 0; // cloaked ships run silent
      if (s.thrusting && !hidden) want.add(this.loop('thrust', s));
      if (s.channel) want.add(this.loop(s.channel.trail ? 'lightWall' : s.channel.damagePerSecond > 0 ? 'channelBeam' : 'tractor', s));
    }
    for (const key of [...this.loops.keys()]) if (!want.has(key)) this.stopLoop(key);
  }

  // ---------------------------------------------------------------- synthesis

  pan(x) {
    if (x === undefined || x === null) return 0;
    const { x: lx, halfWidth, wrap } = this.listener;
    let dx = x - lx;
    if (wrap) dx -= wrap * Math.round(dx / wrap); // short way across the wraparound edge
    const p = (dx / halfWidth) * this.cfg.stereoWidth;
    return Math.max(-1, Math.min(1, p));
  }

  /**
   * Play a named recipe. `x` (arena units) places it in stereo; `ev` lets a
   * recipe use event fields, e.g. "duration": "time" for charge-up sounds.
   */
  play(name, x, ev = {}) {
    if (!name || !this.ready || this.muted) return;
    const recipe = this.cfg.sounds[name];
    if (!recipe) { warnOnce(`Unknown sound "${name}" (add it to config/sound.json "sounds")`); return; }
    const now = this.ctx.currentTime;
    if (recipe.minInterval && now - (this.lastPlayed.get(name) ?? -1) < recipe.minInterval) return;
    this.lastPlayed.set(name, now);

    const out = this.ctx.createStereoPanner();
    out.pan.value = recipe.positional === false ? 0 : this.pan(x);
    out.connect(this.master);
    const detune = recipe.detune ? (Math.random() * 2 - 1) * recipe.detune : 0;
    let end = now;
    if (recipe.sequence) {
      recipe.sequence.forEach((part, i) => { end = Math.max(end, this.voice(part, out, now + i * (recipe.step ?? 0.15), detune, ev)); });
    } else {
      for (const part of recipe.layers ?? [recipe]) end = Math.max(end, this.voice(part, out, now, detune, ev));
    }
    setTimeout(() => out.disconnect(), (end - now + 0.2) * 1000);
  }

  /** One oscillator or noise source with envelopes. Returns its end time. */
  voice(r, out, t0, detune, ev) {
    const ctx = this.ctx;
    let dur = r.duration === 'time' ? Number(ev.time) || 0.5 : r.duration ?? 0.2;
    dur = Math.max(0.02, dur);
    const attack = Math.min(r.attack ?? 0.005, dur / 2);
    const vol = Math.max(0.0002, (r.volume ?? 0.2) * (ev.intensity ?? 1));
    const t1 = t0 + dur;

    const src = this.source(r, t0, t1, detune);
    let node = src;
    if (r.filter) node = this.filter(r.filter, node, t0, t1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t1);
    node.connect(g).connect(out);
    src.start(t0);
    src.stop(t1 + 0.02);
    return t1;
  }

  source(r, t0, t1, detune = 0) {
    const ctx = this.ctx;
    if (r.wave === 'noise') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      return src;
    }
    const osc = ctx.createOscillator();
    osc.type = r.wave ?? 'sine';
    const [f0, f1] = pair(r.freq ?? 440);
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0 && t1 !== undefined) osc.frequency.exponentialRampToValueAtTime(f1, t1);
    osc.detune.value = detune;
    const vib = r.vibrato;
    if (vib) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = vib.rate ?? 8;
      depth.gain.value = vib.depth ?? 20;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t0);
      if (t1 !== undefined) lfo.stop(t1 + 0.02);
      osc.lfo = lfo;
    }
    return osc;
  }

  filter(f, input, t0, t1) {
    const biquad = this.ctx.createBiquadFilter();
    biquad.type = f.type ?? 'lowpass';
    biquad.Q.value = f.q ?? 1;
    const [f0, f1] = pair(f.freq ?? 1000);
    biquad.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0 && t1 !== undefined) biquad.frequency.exponentialRampToValueAtTime(f1, t1);
    input.connect(biquad);
    return biquad;
  }

  /** Start (or keep) a looped sound for a ship; returns its key. */
  loop(name, ship) {
    const key = `${name}:${ship.id}`;
    const r = this.cfg.sounds[this.cfg.events[name]];
    if (!r) return key;
    let l = this.loops.get(key);
    const now = this.ctx.currentTime;
    if (!l) {
      const src = this.source(r, now);
      const node = r.filter ? this.filter(r.filter, src, now) : src;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      const pan = this.ctx.createStereoPanner();
      node.connect(gain).connect(pan).connect(this.master);
      src.start(now);
      l = { src, gain, pan, r };
      this.loops.set(key, l);
    }
    // Loops are keyed per ship so both players' engines can be heard at once.
    l.gain.gain.setTargetAtTime(r.volume ?? 0.1, now, (r.fade ?? 0.08) / 3);
    l.pan.pan.setTargetAtTime(this.pan(ship.x), now, 0.05);
    return key;
  }

  stopLoop(key, instant = false) {
    const l = this.loops.get(key);
    if (!l) return;
    this.loops.delete(key);
    const now = this.ctx.currentTime;
    const fade = instant ? 0.01 : (l.r.fade ?? 0.08);
    l.gain.gain.cancelScheduledValues(now);
    l.gain.gain.setTargetAtTime(0, now, fade / 3);
    l.src.stop(now + fade + 0.05);
    l.src.lfo?.stop(now + fade + 0.05);
    setTimeout(() => l.pan.disconnect(), (fade + 0.2) * 1000);
  }
}

function pair(v) { return Array.isArray(v) ? [v[0], v[1] ?? v[0]] : [v, v]; }

function makeNoise(ctx) {
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function readMuted() {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_STORAGE_KEY) === '1'; } catch { return false; }
}

const warned = new Set();
function warnOnce(msg) {
  if (warned.has(msg)) return;
  warned.add(msg);
  console.warn(msg);
}
