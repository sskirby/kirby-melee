// three.js view of a World. The simulation never knows this exists: each frame
// we mirror entities into meshes by id and turn sim events into effects.
//
// Wraparound is drawn by rendering the world nine times, shifted by one arena
// width/height in each direction, so ships crossing an edge appear on both sides.

import * as THREE from 'three';
import { buildShipModel } from './models.js';
import { makeRng, normAngle, wrapDelta } from './util.js';

const MAX_PARTICLES = 3000;

export class Renderer {
  constructor(canvas, game) {
    this.game = game;
    this.W = game.arena.width;
    this.H = game.arena.height;
    this.canvas = canvas;

    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.autoClear = false;
    this.gl.setClearColor('#03040a');

    const fov = game.render?.cameraFov ?? 32;
    this.fov = fov;
    this.camCfg = { minViewHeight: 800, margin: 260, followSpeed: 3, ...(game.render?.camera ?? {}) };
    this.camera = new THREE.PerspectiveCamera(fov, this.W / this.H, 10, 20000);
    this.bgCamera = new THREE.PerspectiveCamera(fov, this.W / this.H, 10, 20000);
    this.bgCamera.position.set(0, 0, 1000);
    this.view = { x: 0, y: 0, h: this.H };  // camera center and visible height, eased each frame
    this.shake = 0;

    this.bgScene = new THREE.Scene();
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.scene.add(new THREE.AmbientLight('#8090b0', 1.4));
    const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
    sun.position.set(-1, 1.2, 2);
    this.scene.add(sun);

    this.buildStars();
    this.buildPlanet();
    this.buildParticles();

    this.meshes = new Map();   // entity id -> { obj, kind, ... }
    this.effects = [];         // short-lived meshes (beams, flashes)
    this.geo = {
      bolt: new THREE.SphereGeometry(1, 8, 6),
      slug: new THREE.IcosahedronGeometry(1, 1),
      missile: new THREE.ConeGeometry(0.6, 3, 6).rotateZ(-Math.PI / 2),
      beam: new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0),
      flash: new THREE.SphereGeometry(1, 16, 10),
      mine: new THREE.IcosahedronGeometry(1, 0),
      shard: new THREE.OctahedronGeometry(1, 0),
      drone: new THREE.ConeGeometry(0.8, 2.2, 3).rotateZ(-Math.PI / 2),
      leech: new THREE.SphereGeometry(1, 8, 6),
      ring: new THREE.RingGeometry(0.92, 1, 64),
    };
    this.matCache = new Map();

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // ---------------------------------------------------------------- setup

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.gl.setSize(w, h);
    this.aspect = w / h;
    this.camera.aspect = this.bgCamera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.bgCamera.updateProjectionMatrix();
  }

  /** Largest visible height that never shows more than one copy of the arena. */
  maxViewHeight() {
    return Math.min(this.H, this.W / this.aspect);
  }

  /** Frame both ships (taking the short way across the wrap), easing toward the target. */
  updateCamera(world, dt, snap = false) {
    const c = this.camCfg;
    const ships = world ? world.ships.filter((s) => s.alive) : [];
    let tx = this.view.x, ty = this.view.y, th = this.maxViewHeight();
    if (ships.length) {
      const a = ships[0];
      let sx = 0, sy = 0, minX = 0, maxX = 0, minY = 0, maxY = 0;
      for (const s of ships) {
        const dx = wrapDelta(s.x - a.x, this.W), dy = wrapDelta(s.y - a.y, this.H);
        sx += dx; sy += dy;
        minX = Math.min(minX, dx - s.r); maxX = Math.max(maxX, dx + s.r);
        minY = Math.min(minY, dy - s.r); maxY = Math.max(maxY, dy + s.r);
      }
      tx = a.x + (minX + maxX) / 2;
      ty = a.y + (minY + maxY) / 2;
      const needH = Math.max(maxY - minY + 2 * c.margin, (maxX - minX + 2 * c.margin) / this.aspect);
      th = Math.min(this.maxViewHeight(), Math.max(c.minViewHeight, needH));
    }
    const k = snap ? 1 : 1 - Math.exp(-c.followSpeed * dt);
    this.view.x += wrapDelta(tx - this.view.x, this.W) * k;
    this.view.y += wrapDelta(ty - this.view.y, this.H) * k;
    this.view.h += (th - this.view.h) * k;
    // Keep the camera centre inside the arena so the nine copies always cover the view.
    this.view.x = wrapDelta(this.view.x, this.W);
    this.view.y = wrapDelta(this.view.y, this.H);
  }

  buildStars() {
    const n = this.game.render?.starCount ?? 1500;
    const rng = makeRng(7);
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rng() - 0.5) * 2000;
      pos[i * 3 + 1] = (rng() - 0.5) * 1300;
      pos[i * 3 + 2] = -rng() * 400;
      const b = 0.4 + rng() * 0.6;
      const tint = rng();
      col[i * 3] = b * (tint > 0.8 ? 1 : 0.85);
      col[i * 3 + 1] = b * 0.9;
      col[i * 3 + 2] = b * (tint < 0.3 ? 1 : 0.85);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.bgScene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, vertexColors: true, sizeAttenuation: false })));
  }

  buildPlanet() {
    const p = this.game.planet;
    const tex = planetTexture(p.colors ?? ['#3366aa', '#448855', '#ccbb88']);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(p.radius, 48, 32),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 }),
    );
    mesh.rotation.x = 0.5;
    const spin = new THREE.Group();
    spin.add(mesh);
    spin.position.set(p.x, p.y, 0);
    this.planetMesh = mesh;

    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(p.radius * 1.12, 48, 32),
      new THREE.MeshBasicMaterial({ color: p.atmosphereColor ?? '#6ab8ff', transparent: true, opacity: 0.18, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    spin.add(atmo);

    if (this.game.render?.showGravityRings) {
      for (const k of [2, 3.2, 4.6]) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(p.radius * k - 0.8, p.radius * k + 0.8, 96),
          new THREE.MeshBasicMaterial({ color: p.atmosphereColor ?? '#6ab8ff', transparent: true, opacity: 0.12 / k * 2, depthWrite: false }),
        );
        ring.position.z = -5;
        spin.add(ring);
      }
    }
    this.root.add(spin);
  }

  buildParticles() {
    const g = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pCol = new Float32Array(MAX_PARTICLES * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    this.particles = new THREE.Points(g, new THREE.PointsMaterial({
      size: 4.5, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    }));
    this.particles.frustumCulled = false;
    this.root.add(this.particles);
    this.pData = Array.from({ length: MAX_PARTICLES }, () => ({ life: 0, max: 1, vx: 0, vy: 0, r: 0, g: 0, b: 0 }));
    this.pNext = 0;
    this.rng = makeRng(99);
  }

  // ---------------------------------------------------------------- effects

  spawnParticles(x, y, count, color, speed, life, baseVx = 0, baseVy = 0) {
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const idx = this.pNext++ % MAX_PARTICLES;
      const d = this.pData[idx];
      const a = this.rng() * Math.PI * 2;
      const s = speed * (0.2 + this.rng() * 0.8);
      d.vx = baseVx + Math.cos(a) * s;
      d.vy = baseVy + Math.sin(a) * s;
      d.max = d.life = life * (0.5 + this.rng() * 0.5);
      const v = 0.7 + this.rng() * 0.3;
      d.r = c.r * v; d.g = c.g * v; d.b = c.b * v;
      this.pPos[idx * 3] = x;
      this.pPos[idx * 3 + 1] = y;
      this.pPos[idx * 3 + 2] = 5;
    }
  }

  flash(x, y, radius, color, duration) {
    const m = new THREE.Mesh(this.geo.flash, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(x, y, 8);
    m.scale.setScalar(radius * 0.3);
    this.root.add(m);
    this.effects.push({ obj: m, t: 0, duration, update: (k) => { m.scale.setScalar(radius * (0.3 + k)); m.material.opacity = 0.9 * (1 - k); } });
  }

  handleEvents(events, world) {
    for (const e of events) {
      switch (e.type) {
        case 'explosion': {
          const big = !e.debris;
          this.spawnParticles(e.x, e.y, big ? 260 : 50, big ? '#ffb060' : '#bba98f', big ? 260 : 90, big ? 1.6 : 0.9);
          if (big) {
            this.spawnParticles(e.x, e.y, 120, '#ffffff', 140, 0.8);
            this.spawnParticles(e.x, e.y, 80, e.color, 200, 1.2);
            this.flash(e.x, e.y, e.size * 1.5, '#ffd090', 0.6);
            this.shake = Math.max(this.shake, 14);
          } else {
            this.flash(e.x, e.y, e.size, '#c8b8a0', 0.3);
            this.shake = Math.max(this.shake, 3);
          }
          break;
        }
        case 'hit':
          this.spawnParticles(e.x, e.y, 10 + e.amount * 6, '#ffcf8a', 120, 0.45);
          this.shake = Math.max(this.shake, Math.min(6, e.amount * 1.5));
          break;
        case 'deflect': {
          const s = world.ships.find((sh) => sh.id === e.id);
          this.spawnParticles(e.x, e.y, 14, s?.cfg.secondary?.color ?? '#88bbff', 140, 0.4);
          break;
        }
        case 'impact':
          this.spawnParticles(e.x, e.y, 8, e.color, 80, 0.35);
          break;
        case 'fizzle':
          this.spawnParticles(e.x, e.y, 3, e.color, 30, 0.25);
          break;
        case 'blink':
          this.spawnParticles(e.fromX, e.fromY, 40, e.color, 120, 0.6);
          this.spawnParticles(e.x, e.y, 40, e.color, 160, 0.6);
          this.flash(e.x, e.y, 40, e.color, 0.25);
          break;
        case 'pulse': {
          const m = new THREE.Mesh(this.geo.ring, new THREE.MeshBasicMaterial({ color: e.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          m.position.set(e.x, e.y, 4);
          this.root.add(m);
          this.effects.push({ obj: m, t: 0, duration: 0.4, update: (k) => { m.scale.setScalar(e.radius * (0.2 + 0.8 * k)); m.material.opacity = 1 - k; } });
          this.spawnParticles(e.x, e.y, 40, e.color, e.radius * 2, 0.4);
          break;
        }
        case 'heal':
          this.spawnParticles(e.x, e.y, 12, '#7dff8a', 60, 0.6);
          break;
        case 'cloak':
        case 'decloak':
          this.spawnParticles(e.x, e.y, 30, e.color ?? '#88ffcc', 90, 0.5);
          break;
        case 'buff': {
          const s = world.ships.find((sh) => sh.id === e.id);
          if (s) this.spawnParticles(s.x, s.y, 20, e.color, 100, 0.4);
          break;
        }
        case 'beam': {
          const m = new THREE.Mesh(this.geo.beam, new THREE.MeshBasicMaterial({ color: e.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
          m.position.set(e.x, e.y, 6);
          m.rotation.z = e.angle;
          m.scale.set(e.length, e.width, e.width);
          this.root.add(m);
          this.effects.push({ obj: m, t: 0, duration: e.duration * 2, update: (k) => { m.material.opacity = 1 - k; m.scale.y = e.width * (1 - k * 0.7); } });
          this.spawnParticles(e.x + Math.cos(e.angle) * e.length, e.y + Math.sin(e.angle) * e.length, 6, e.color, 80, 0.3);
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------- sync

  material(color, kind) {
    const key = `${kind}:${color}`;
    if (!this.matCache.has(key)) {
      this.matCache.set(key, kind === 'glow'
        ? new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
        : new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, flatShading: true, roughness: 0.4, metalness: 0.6 }));
    }
    return this.matCache.get(key);
  }

  makeMesh(e) {
    if (e.kind === 'ship') {
      const model = buildShipModel(e.cfg);
      const r = this.game.render ?? {};
      if (r.showPlayerRings !== false) {
        // A faint ring in the player's color, so mirror matches stay readable.
        const color = r.playerColors?.[e.player] ?? '#ffffff';
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.3 + 4 / e.r, 1.3 + 6.5 / e.r, 48), // constant ~2.5 units thick
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }),
        );
        ring.position.z = -0.5;
        model.root.add(ring);
        model.ring = ring;
      }
      // Charge glow at the nose, spool ring, buff halo, tractor beam.
      model.charge = new THREE.Mesh(this.geo.flash, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      model.charge.position.set(1.1, 0, 0.3);
      model.charge.visible = false;
      model.root.add(model.charge);
      model.halo = new THREE.Mesh(new THREE.RingGeometry(1.7, 1.95, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
      model.halo.visible = false;
      model.root.add(model.halo);
      this.root.add(model.root);
      const tractor = new THREE.Mesh(this.geo.beam, new THREE.MeshBasicMaterial({ color: e.cfg.secondary?.color ?? '#9fe0ff', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
      tractor.visible = false;
      this.root.add(tractor);
      return { obj: model.root, model, tractor, extra: [tractor] };
    }
    if (e.kind === 'asteroid') {
      const rng = makeRng(e.id * 7919);
      const g = new THREE.IcosahedronGeometry(1, 1);
      const pos = g.attributes.position;
      // Lumpy rock: push each vertex in or out, keeping shared vertices together.
      const seen = new Map();
      for (let i = 0; i < pos.count; i++) {
        const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
        if (!seen.has(key)) seen.set(key, 0.75 + rng() * 0.45);
        const k = seen.get(key);
        pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k);
      }
      g.computeVertexNormals();
      const shade = 0.75 + rng() * 0.4;
      const color = new THREE.Color(this.game.asteroids.color ?? '#888').multiplyScalar(shade);
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 1 }));
      m.scale.setScalar(e.r);
      this.root.add(m);
      return { obj: m, spin: new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(), spinRate: 0.3 + rng() * 1.2 };
    }
    if (e.kind === 'drone') {
      const m = e.type === 'leech'
        ? new THREE.Mesh(this.geo.leech, this.material(e.color, 'solid'))
        : new THREE.Mesh(this.geo.drone, this.material(e.color, 'solid'));
      m.scale.setScalar(e.r);
      this.root.add(m);
      return { obj: m };
    }
    // Projectile
    let m;
    if (e.look === 'mine') {
      m = new THREE.Mesh(this.geo.mine, this.material(e.color, 'solid'));
      m.scale.setScalar(e.r);
    } else if (e.look === 'shard') {
      m = new THREE.Mesh(this.geo.shard, this.material(e.color, 'glow'));
      m.scale.set(e.r * 2, e.r * 0.8, e.r * 0.8);
    } else if (e.look === 'missile') {
      m = new THREE.Group();
      const body = new THREE.Mesh(this.geo.missile, this.material(e.color, 'solid'));
      const tail = new THREE.Mesh(this.geo.bolt, this.material('#ffb060', 'glow'));
      tail.position.x = -1.8;
      tail.scale.set(1.2, 0.6, 0.6);
      m.add(body, tail);
      m.scale.setScalar(e.r * 0.9);
    } else if (e.look === 'slug') {
      m = new THREE.Mesh(this.geo.slug, this.material(e.color, 'solid'));
      m.scale.setScalar(e.r);
    } else {
      m = new THREE.Mesh(this.geo.bolt, this.material(e.color, 'glow'));
      m.scale.set(e.r * 3, e.r, e.r);
    }
    this.root.add(m);
    return { obj: m };
  }

  sync(world, frameDt) {
    const live = new Set();
    const all = [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones];
    for (const e of all) {
      live.add(e.id);
      let rec = this.meshes.get(e.id);
      if (!rec) { rec = this.makeMesh(e); this.meshes.set(e.id, rec); }
      rec.obj.position.set(e.x, e.y, 0);
      if (e.kind === 'ship') {
        rec.obj.visible = e.alive;
        rec.obj.rotation.set(0, 0, e.angle);
        // Bank into turns a little for a bit of 3D life.
        rec.bank = (rec.bank ?? 0) * 0.85 + normAngle((rec.lastAngle ?? e.angle) - e.angle) * 4;
        rec.lastAngle = e.angle;
        rec.model.root.children[0].rotation.x = Math.max(-0.6, Math.min(0.6, rec.bank * 4));
        for (const f of rec.model.flames) {
          const len = e.thrusting ? 0.7 + this.rng() * 0.5 : 0.12;
          f.scale.set(1, len, 1);
        }
        const m = rec.model;
        const cloaked = e.cloak > 0;
        m.body.visible = !cloaked;
        if (m.ring) m.ring.material.opacity = cloaked ? 0.18 + 0.08 * Math.sin(world.time * 12) : 0.55;
        // Charging beam: a glow at the nose that grows until it fires.
        m.charge.visible = !!e.charging;
        if (e.charging) {
          const k = 1 - e.charging.t / e.charging.ab.chargeTime;
          m.charge.material.color.set(e.charging.ab.color);
          m.charge.scale.setScalar(0.15 + k * 0.45);
        }
        // Jump spool or active buff: a pulsing halo.
        const halo = e.spool ? e.spool.ab : e.buff ? e.buff.ab : e.invuln > 0 ? e.cfg.secondary : null;
        m.halo.visible = !!halo;
        if (halo) {
          m.halo.material.color.set(halo.color ?? '#ffffff');
          const k = e.spool ? e.spool.t / Math.max(0.01, e.spool.ab.spoolTime) : 0.5 + 0.5 * Math.sin(world.time * 10);
          m.halo.scale.setScalar(e.spool ? 0.6 + k : 1 + 0.08 * k);
        }
        // Tractor beam toward the target, or a faint cone forward when it has none.
        rec.tractor.visible = e.alive && !!e.channel;
        if (rec.tractor.visible) {
          let len = e.channel.range, ang = e.angle;
          if (e.tractorTarget) {
            const dx = wrapDelta(e.tractorTarget.x - e.x, this.W), dy = wrapDelta(e.tractorTarget.y - e.y, this.H);
            len = Math.hypot(dx, dy); ang = Math.atan2(dy, dx);
          }
          rec.tractor.position.set(e.x, e.y, 2);
          rec.tractor.rotation.z = ang;
          const flick = 0.25 + 0.15 * Math.sin(world.time * 40);
          rec.tractor.material.opacity = e.tractorTarget ? flick + 0.15 : flick * 0.4;
          rec.tractor.scale.set(len, e.tractorTarget ? 10 : 4, 4);
        }
        rec.model.shield.visible = e.shield > 0;
        if (e.shield > 0) rec.model.shield.material.opacity = 0.2 + 0.15 * Math.sin(world.time * 30);
        if (e.thrusting && !cloaked && this.rng() < 0.5) {
          const bx = e.x - Math.cos(e.angle) * e.r * 1.1, by = e.y - Math.sin(e.angle) * e.r * 1.1;
          this.spawnParticles(bx, by, 1, e.cfg.model.engine, 30, 0.35, -Math.cos(e.angle) * 80 + e.vx, -Math.sin(e.angle) * 80 + e.vy);
        }
      } else if (e.kind === 'asteroid') {
        rec.obj.rotateOnAxis(rec.spin, rec.spinRate * frameDt);
      } else if (e.look === 'mine') {
        rec.obj.rotation.z += frameDt * 2;
        rec.obj.scale.setScalar(e.r * (1 + 0.15 * Math.sin(world.time * 8 + e.id)));
      } else {
        rec.obj.rotation.set(0, 0, e.angle);
      }
    }
    for (const [id, rec] of this.meshes) {
      if (!live.has(id)) {
        this.root.remove(rec.obj);
        for (const x of rec.extra ?? []) this.root.remove(x);
        if (rec.obj.geometry && rec.spin) rec.obj.geometry.dispose();
        this.meshes.delete(id);
      }
    }
  }

  updateParticles(dt) {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const d = this.pData[i];
      if (d.life <= 0) { this.pCol[i * 3] = this.pCol[i * 3 + 1] = this.pCol[i * 3 + 2] = 0; continue; }
      d.life -= dt;
      const k = Math.max(0, d.life / d.max);
      this.pPos[i * 3] += d.vx * dt;
      this.pPos[i * 3 + 1] += d.vy * dt;
      this.pCol[i * 3] = d.r * k;
      this.pCol[i * 3 + 1] = d.g * k;
      this.pCol[i * 3 + 2] = d.b * k;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.color.needsUpdate = true;
  }

  updateEffects(dt) {
    this.effects = this.effects.filter((fx) => {
      fx.t += dt;
      const k = Math.min(1, fx.t / fx.duration);
      fx.update(k);
      if (k >= 1) { this.root.remove(fx.obj); fx.obj.material.dispose(); return false; }
      return true;
    });
  }

  /** Remove everything that belongs to a match (call before starting a new one). */
  reset() {
    for (const rec of this.meshes.values()) { this.root.remove(rec.obj); for (const x of rec.extra ?? []) this.root.remove(x); }
    this.meshes.clear();
    for (const fx of this.effects) this.root.remove(fx.obj);
    this.effects = [];
    for (const d of this.pData) d.life = 0;
  }

  // ---------------------------------------------------------------- draw

  render(world, frameDt) {
    if (world) {
      this.handleEvents(world.drainEvents(), world);
      this.sync(world, frameDt);
    }
    this.updateParticles(frameDt);
    this.updateEffects(frameDt);
    this.planetMesh.rotation.y += ((this.game.planet.rotationSpeed ?? 6) * Math.PI / 180) * frameDt;

    this.updateCamera(world, frameDt);
    this.shake *= Math.pow(0.02, frameDt);
    const sx = (this.rng() - 0.5) * this.shake, sy = (this.rng() - 0.5) * this.shake;
    const height = this.view.h / 2 / Math.tan((this.fov * Math.PI) / 360);
    this.camera.position.set(this.view.x + sx, this.view.y + sy, height);
    this.camera.lookAt(this.view.x + sx, this.view.y + sy, 0);
    // Stars drift slowly with the camera for a hint of parallax.
    this.bgCamera.position.set(this.view.x * 0.08, this.view.y * 0.08, 1000);
    this.bgCamera.lookAt(this.view.x * 0.08, this.view.y * 0.08, 0);

    this.gl.clear();
    this.gl.render(this.bgScene, this.bgCamera);
    for (const ox of [-this.W, 0, this.W]) {
      for (const oy of [-this.H, 0, this.H]) {
        this.root.position.set(ox, oy, 0);
        this.gl.render(this.scene, this.camera);
      }
    }
    this.root.position.set(0, 0, 0);
  }
}

function planetTexture(colors) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  const rng = makeRng(42);
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, 0, c.width, c.height);
  // Continents: overlapping blobs in the land colors.
  for (let i = 0; i < 140; i++) {
    const col = colors[1 + Math.floor(rng() * Math.max(1, colors.length - 2))] ?? colors[0];
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.5 + rng() * 0.5;
    const x = rng() * c.width, y = 30 + rng() * (c.height - 60), r = 6 + rng() * 26;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.6, r, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Polar caps and cloud streaks in the last color.
  ctx.fillStyle = colors[colors.length - 1];
  ctx.globalAlpha = 0.9;
  ctx.fillRect(0, 0, c.width, 14);
  ctx.fillRect(0, c.height - 14, c.width, 14);
  ctx.globalAlpha = 0.25;
  for (let i = 0; i < 40; i++) {
    ctx.beginPath();
    ctx.ellipse(rng() * c.width, rng() * c.height, 30 + rng() * 60, 3 + rng() * 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
