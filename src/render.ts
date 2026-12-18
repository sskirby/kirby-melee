// three.js view of a World. The simulation never knows this exists: each frame
// we mirror entities into meshes by id and turn sim events into effects.
//
// Wraparound is drawn by rendering the world nine times, shifted by one arena
// width/height in each direction, so ships crossing an edge appear on both sides.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildShipModel, prepareSurfaces, type ShipModel } from './models.ts';
import { Explosions } from './explosions.ts';
import { buildAsteroid, buildDrone, buildProjectile, animateParts, PROJECTILE_SCALE } from './props.ts';
import { planetTextures, atmosphereMaterial, nebulaTexture, nebulaFullness, galaxyTexture, GALAXY_TYPES, glowSprite } from './textures.ts';
import { fixedTheme, type Theme } from './theme.ts';
import { makeRng, normAngle, wrapDelta, type Rng } from './util.ts';
import type { World, SimEvent, Ship, Asteroid, Projectile, Drone, Well, Zone, Wall } from './sim.ts';
import type { CameraConfig, Color, GameConfig, StatusKind } from './types.ts';

/** Halo colors for status effects on a ship, most serious first. */
const STATUS_ORDER: StatusKind[] = ['shutdown', 'freeze', 'invert'];
const STATUS_COLORS: Record<StatusKind, Color> = { shutdown: '#9fd8ff', freeze: '#d8f4ff', invert: '#ff7ad8' };

type GlowMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
type SolidMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

/** A ship's model plus the overlays the renderer adds to it. */
type ShipView = ShipModel & { ring?: GlowMesh; charge: GlowMesh; halo: GlowMesh };

/** What the renderer keeps for one entity, by id. */
interface MeshRecord { obj: THREE.Object3D; extra?: THREE.Object3D[]; anim?: THREE.Object3D[] }
interface ShipRecord extends MeshRecord { model: ShipView; tractor: GlowMesh; tether: SolidMesh; bank?: number; lastAngle?: number }
interface WellRecord extends MeshRecord { rings: GlowMesh[] }
interface ZoneRecord extends MeshRecord { disc: GlowMesh; edge: GlowMesh }
interface AsteroidRecord extends MeshRecord { obj: SolidMesh; baseColor: THREE.Color; spin: THREE.Vector3; spinRate: number; lastHp?: number; flash?: number }
interface DecoyRecord extends MeshRecord { decoy: ShipModel }

/** Anything the renderer draws for a World. */
type Drawable = Ship | Asteroid | Projectile | Drone | Well | Zone | Wall;

/** A short-lived mesh (beam, flash, ring); `update` gets 0..1 through its life. */
interface Effect { obj: GlowMesh; t: number; duration: number; update: (k: number) => void }

interface Particle { life: number; max: number; vx: number; vy: number; r: number; g: number; b: number }

/** A color pushed above 1.0 so the bloom pass picks it up. */
const hot = (c: THREE.ColorRepresentation, k = 2.5) => new THREE.Color(c).multiplyScalar(k);

const MAX_PARTICLES = 4000;

/** Free the GPU side (geometry, materials, textures) of everything under obj. */
function disposeTree(obj: THREE.Object3D): void {
  type WithMaps = THREE.Material & { map?: THREE.Texture | null; emissiveMap?: THREE.Texture | null; uniforms?: Record<string, THREE.IUniform> };
  obj.traverse((node) => {
    const o = node as Partial<THREE.Mesh>;
    o.geometry?.dispose();
    const mats = (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) as WithMaps[];
    for (const m of mats) {
      for (const k of ['map', 'emissiveMap'] as const) m[k]?.dispose();
      // The star material and sprite are shared across matches.
      if (m.uniforms?.map?.value) continue;
      m.dispose();
    }
  });
}

/** Composer pass that draws the background, then the world nine times for wraparound. */
class WrapWorldPass extends Pass {
  view: Renderer;
  constructor(view: Renderer) { super(); this.view = view; this.needsSwap = false; }
  override render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clear();
    this.view.drawScenes();
  }
}

export class Renderer {
  game: GameConfig;
  /** Arena width and height. */
  W: number;
  H: number;
  canvas: HTMLCanvasElement;
  gl: THREE.WebGLRenderer;
  sprite: THREE.CanvasTexture;
  time = 0;
  fov: number;
  camCfg: CameraConfig;
  camera: THREE.PerspectiveCamera;
  bgCamera: THREE.PerspectiveCamera;
  /** Camera center and visible height, eased each frame. */
  view: { x: number; y: number; h: number };
  shake = 0;
  aspect = 1;
  bgScene = new THREE.Scene();
  scene = new THREE.Scene();
  root = new THREE.Group();
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  explosions: Explosions;
  /** Entity id -> its meshes. */
  meshes = new Map<number, MeshRecord>();
  /** Short-lived meshes (beams, flashes). */
  effects: Effect[] = [];
  /** Nebulas fading in after their textures arrive. */
  fadeIns: { material: THREE.MeshBasicMaterial; opacity: number; t: number }[] = [];
  geo: { bolt: THREE.SphereGeometry; beam: THREE.BoxGeometry; flash: THREE.SphereGeometry; ring: THREE.RingGeometry };
  matCache = new Map<string, THREE.MeshBasicMaterial | THREE.MeshStandardMaterial>();
  onResize: () => void;
  theme!: Theme;
  themeKey?: string;
  /** The theme buildTheme() last checked. */
  builtTheme?: Theme;
  bgGroup?: THREE.Group;
  starMaterial?: THREE.ShaderMaterial;
  planetHolder?: THREE.Group;
  planetMesh!: SolidMesh;
  cloudMesh: SolidMesh | null = null;
  // Particles: positions, colors and state, MAX_PARTICLES of each.
  pPos!: Float32Array;
  pCol!: Float32Array;
  particles!: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  pData!: Particle[];
  pNext = 0;
  rng!: Rng;

  constructor(canvas: HTMLCanvasElement, game: GameConfig) {
    this.game = game;
    this.W = game.arena.width;
    this.H = game.arena.height;
    this.canvas = canvas;

    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.autoClear = false;
    this.gl.setClearColor('#020309');
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 0.9;
    this.sprite = glowSprite();

    const fov = game.render?.cameraFov ?? 32;
    this.fov = fov;
    this.camCfg = { minViewHeight: 800, margin: 260, followSpeed: 3, ...(game.render?.camera ?? {}) };
    this.camera = new THREE.PerspectiveCamera(fov, this.W / this.H, 10, 20000);
    this.bgCamera = new THREE.PerspectiveCamera(fov, this.W / this.H, 10, 20000);
    this.bgCamera.position.set(0, 0, 1000);
    this.view = { x: 0, y: 0, h: this.H };
    this.scene.add(this.root);

    // Lighting: a warm key "sun", a cool rim from the opposite side, soft fill,
    // and a studio environment map so metal hulls catch highlights.
    this.scene.add(new THREE.HemisphereLight('#9fb4ff', '#1a1020', 0.45));
    const sun = new THREE.DirectionalLight('#fff1dc', 1.7);
    sun.position.set(-1, 1.2, 2);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight('#6fa8ff', 0.7);
    rim.position.set(1.2, -1, 0.6);
    this.scene.add(rim);
    const pmrem = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.25;

    const bloom = { strength: 0.75, radius: 0.5, threshold: 0.82, ...(game.render?.bloom ?? {}) };
    this.composer = new EffectComposer(this.gl, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new WrapWorldPass(this));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), bloom.strength, bloom.radius, bloom.threshold);
    if (bloom.strength > 0) this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Ship and asteroid surface textures take a moment: start them in the workers now.
    prepareSurfaces();
    // No theme yet: the first match (or the menu's demo) rolls its own, and the
    // first drawn frame builds it (buildTheme), falling back to the config's
    // fixed theme if nothing set one.
    this.buildParticles();
    this.explosions = new Explosions(this.root, game, (...args) => this.spawnParticles(...args));

    this.geo = {
      bolt: new THREE.SphereGeometry(1, 8, 6),
      beam: new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0),
      flash: new THREE.SphereGeometry(1, 16, 10),
      ring: new THREE.RingGeometry(0.92, 1, 64),
    };
    this.resize();
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
  }

  /** Let go of the GPU context (online play swaps in a renderer for the host's config). */
  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.gl.dispose();
    this.gl.forceContextLoss();
  }

  // ---------------------------------------------------------------- setup

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.gl.setSize(w, h);
    this.composer?.setPixelRatio(this.gl.getPixelRatio());
    this.composer?.setSize(w, h);
    this.aspect = w / h;
    this.camera.aspect = this.bgCamera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.bgCamera.updateProjectionMatrix();
  }

  /** Largest visible height that never shows more than one copy of the arena. */
  maxViewHeight(): number {
    return Math.min(this.H, this.W / this.aspect);
  }

  /** Frame both ships (taking the short way across the wrap), easing toward the target. */
  updateCamera(world: World | null | undefined, dt: number, snap = false): void {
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

  /**
   * Dress the arena for a match: sky, planet and asteroid color come from the
   * match's theme (src/theme.ts), rolled from its seed. The sky and planet are
   * built at the next drawn frame (buildTheme), and only when the look changes,
   * since the textures take a moment to make: a world that is never drawn (a
   * demo replaced at once, online play with drawing off) costs nothing.
   */
  setTheme(theme: Theme): void {
    this.theme = theme;
  }

  /** Build the sky and planet for the current theme, at a drawn frame, if they don't match it yet. */
  buildTheme(): void {
    this.theme ??= fixedTheme(this.game);
    const theme = this.theme;
    if (theme === this.builtTheme) return; // the usual case: checked every frame
    this.builtTheme = theme;
    const key = JSON.stringify([theme.planet, theme.background]);
    if (key === this.themeKey) return;
    this.themeKey = key;
    this.buildBackground(theme.background);
    this.buildPlanet(theme.planet);
  }

  buildBackground(bg: Theme['background']): void {
    const r: Partial<GameConfig['render']> = this.game.render ?? {};
    const rng = makeRng(bg.seed);
    if (this.bgGroup) { this.bgScene.remove(this.bgGroup); disposeTree(this.bgGroup); }
    const bgGroup = new THREE.Group();
    this.bgGroup = bgGroup;
    this.bgScene.add(bgGroup);

    // Nebulas: big soft planes at different depths, so they drift at different rates.
    const all = r.nebulaPalettes ?? [
      ['#1a0b3a', '#5b2a86', '#c04f9e', '#ff9a8b'],
      ['#06213a', '#11698e', '#19a7a8', '#b8f3e0'],
      ['#2a0a12', '#8a1f3d', '#e0633a', '#ffd38a'],
    ];
    const palettes = bg.palettes ? bg.palettes.map((i) => all[i]) : all;
    const placements = [
      { x: -380, y: 160, z: -650, s: 1700, o: 0.75 },
      { x: 480, y: -260, z: -500, s: 1400, o: 0.55 },
      { x: 120, y: 380, z: -800, s: 1500, o: 0.4 },
      { x: -620, y: -360, z: -900, s: 1500, o: 0.26 },
      { x: 760, y: 330, z: -950, s: 1500, o: 0.24 },
      { x: -820, y: 460, z: -750, s: 1300, o: 0.28 },
      { x: 280, y: -520, z: -850, s: 1400, o: 0.24 },
    ];
    // Each match shuffles the layout a little and draws new clouds. Some
    // noise seeds come out almost empty or very thick: keep looking until one
    // is in between, and dim the thicker ones so the sky never gets brighter
    // than the hand-picked one it replaced.
    placements.forEach((pl, i) => {
      let seed = 1, full = 1;
      for (let tries = 0; tries < 40; tries++) {
        seed = 1 + Math.floor(rng() * 100000);
        full = nebulaFullness(seed);
        if (full >= 0.35 && full <= 1.6) break;
      }
      const pal = palettes[i % palettes.length];
      const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(pl.s, pl.s), material);
      // The cloud is made in a worker: show the plane once it arrives, fading in.
      m.visible = false;
      nebulaTexture(pal, seed).then((map) => {
        if (this.bgGroup !== bgGroup) { map.dispose(); return; } // the sky changed meanwhile
        material.map = map;
        material.needsUpdate = true;
        m.visible = true;
        this.fadeIns.push({ material, opacity: pl.o * Math.min(1, 0.7 / full), t: 0 });
      }, (err) => console.error('Could not make a nebula texture', err));
      m.position.set(pl.x + (rng() - 0.5) * 400, pl.y + (rng() - 0.5) * 300, pl.z);
      m.rotation.z = rng() * Math.PI * 2;
      bgGroup.add(m);
    });

    // Distant galaxies: every type at least once, then random picks, each with its
    // own tint, size, tilt and spin. A sprinkle of tiny far-off smudges behind them.
    const tints = ['#bcd4ff', '#ffd2b0', '#d8c4ff', '#b8fff0', '#ffe9c4', '#c4dcff'];
    const count = r.galaxyCount ?? 8;
    const gseed = Math.floor(rng() * 10000);
    for (let i = 0; i < count + (r.distantGalaxyCount ?? 14); i++) {
      const far = i >= count;
      const type = far ? GALAXY_TYPES[Math.floor(rng() * GALAXY_TYPES.length)]
        : i < GALAXY_TYPES.length ? GALAXY_TYPES[i] : GALAXY_TYPES[Math.floor(rng() * GALAXY_TYPES.length)];
      const tilt = type === 'edgeOn' ? 1 : 0.3 + rng() * 0.7;
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: galaxyTexture(gseed + 31 + i * 7, tints[Math.floor(rng() * tints.length)], type, far ? 64 : 256), transparent: true, opacity: far ? 0.55 : 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      const size = far ? 10 + rng() * 18 : 45 + rng() * 120;
      m.scale.set(size, size * tilt, 1);
      m.rotation.z = rng() * Math.PI;
      m.position.set((rng() - 0.5) * 1500, (rng() - 0.5) * 900, far ? -500 - rng() * 200 : -250 - rng() * 350);
      bgGroup.add(m);
    }

    // Stars: varied size and color, gently twinkling.
    const n = r.starCount ?? 1500;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n);
    const temps = ['#9bb0ff', '#cad7ff', '#f8f7ff', '#fff4ea', '#ffd2a1', '#ffcc6f'];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rng() - 0.5) * 2200;
      pos[i * 3 + 1] = (rng() - 0.5) * 1400;
      pos[i * 3 + 2] = -rng() * 450;
      const c = new THREE.Color(temps[Math.floor(rng() * temps.length)]).multiplyScalar(0.5 + rng() * 0.6);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      size[i] = rng() < 0.03 ? 5 + rng() * 4 : 1.2 + Math.pow(rng(), 3) * 3;
      phase[i] = rng() * Math.PI * 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    this.starMaterial ??= new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, map: { value: this.sprite }, pixelRatio: { value: this.gl.getPixelRatio() } },
      vertexShader: `
        attribute float size; attribute float phase; attribute vec3 color;
        uniform float time; uniform float pixelRatio;
        varying vec3 vColor;
        void main() {
          float tw = 0.75 + 0.25 * sin(time * (1.5 + fract(phase * 7.0) * 2.5) + phase);
          vColor = color * tw;
          gl_PointSize = size * pixelRatio * (0.8 + 0.4 * tw);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D map; varying vec3 vColor;
        void main() { gl_FragColor = vec4(vColor, 1.0) * texture2D(map, gl_PointCoord); }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    bgGroup.add(new THREE.Points(g, this.starMaterial));
  }

  buildPlanet(p: Theme['planet']): void {
    const at = this.game.planet;
    if (this.planetHolder) { this.root.remove(this.planetHolder); disposeTree(this.planetHolder); }
    const holder = new THREE.Group();
    holder.position.set(at.x, at.y, 0);
    const tilt = new THREE.Group();
    tilt.rotation.x = 0.45;
    tilt.rotation.y = 0.2;
    const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, envMapIntensity: 0.15 });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 96, 64), material);
    // The surface is made in workers: until it arrives only the atmosphere shows (a moment at most).
    mesh.visible = false;
    tilt.add(mesh);
    this.planetMesh = mesh;
    this.cloudMesh = null;
    planetTextures(p).then(({ surface, clouds, emissive }) => {
      if (this.planetHolder !== holder) { surface.dispose(); clouds?.dispose(); emissive?.dispose(); return; } // a newer planet replaced this one
      material.map = surface;
      if (emissive) Object.assign(material, { emissiveMap: emissive, emissive: new THREE.Color('#ffffff'), emissiveIntensity: p.glow || 1 });
      material.needsUpdate = true;
      mesh.visible = true;
      if (clouds) {
        this.cloudMesh = new THREE.Mesh(
          new THREE.SphereGeometry(p.radius * 1.02, 96, 64),
          new THREE.MeshStandardMaterial({ map: clouds, color: p.cloudColor ?? '#ffffff', transparent: true, depthWrite: false, roughness: 1, metalness: 0, envMapIntensity: 0.1 }),
        );
        this.cloudMesh.rotation.y = mesh.rotation.y;
        tilt.add(this.cloudMesh);
      }
    }, (err) => console.error('Could not make the planet textures', err));

    holder.add(tilt);
    const atmoColor = p.atmosphereColor ?? '#6ab8ff';
    holder.add(new THREE.Mesh(new THREE.SphereGeometry(p.radius * 1.15, 64, 48), atmosphereMaterial(atmoColor, { halo: true, strength: 0.9, power: 2.2, shell: 1.15 })));
    holder.add(new THREE.Mesh(new THREE.SphereGeometry(p.radius * 1.025, 64, 48), atmosphereMaterial(atmoColor, { strength: 0.8, power: 3.5 })));

    if (this.game.render?.showGravityRings) {
      // Ring spacing follows the planet's size; brightness hints at its pull.
      const pull = Math.min(1.6, Math.max(0.6, p.mass / at.mass));
      for (const k of [2, 3.2, 4.6]) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(p.radius * k - 0.6, p.radius * k + 0.6, 128),
          new THREE.MeshBasicMaterial({ color: atmoColor, transparent: true, opacity: (0.16 / k) * pull, depthWrite: false }),
        );
        ring.position.z = -p.radius;
        holder.add(ring);
      }
    }
    this.planetHolder = holder;
    this.root.add(holder);
  }

  buildParticles(): void {
    const g = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pCol = new Float32Array(MAX_PARTICLES * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    this.particles = new THREE.Points(g, new THREE.PointsMaterial({
      size: 9, map: this.sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    }));
    this.particles.frustumCulled = false;
    this.root.add(this.particles);
    this.pData = Array.from({ length: MAX_PARTICLES }, () => ({ life: 0, max: 1, vx: 0, vy: 0, r: 0, g: 0, b: 0 }));
    this.pNext = 0;
    this.rng = makeRng(99);
  }

  // ---------------------------------------------------------------- effects

  spawnParticles(x: number, y: number, count: number, color: Color, speed: number, life: number, baseVx = 0, baseVy = 0): void {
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
      d.r = c.r * v * 1.8; d.g = c.g * v * 1.8; d.b = c.b * v * 1.8;
      this.pPos[idx * 3] = x;
      this.pPos[idx * 3 + 1] = y;
      this.pPos[idx * 3 + 2] = 5;
    }
  }

  flash(x: number, y: number, radius: number, color: Color, duration: number): void {
    const m = new THREE.Mesh(this.geo.flash, new THREE.MeshBasicMaterial({ color: hot(color, 2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(x, y, 8);
    m.scale.setScalar(radius * 0.3);
    this.root.add(m);
    this.effects.push({ obj: m, t: 0, duration, update: (k) => { m.scale.setScalar(radius * (0.3 + k)); m.material.opacity = 0.9 * (1 - k); } });
  }

  handleEvents(events: SimEvent[], world: World): void {
    for (const e of events) {
      switch (e.type) {
        case 'explosion': {
          const big = !e.debris;
          if (big) {
            // The ship breaks apart inside a fireball (see explosions.js).
            const s = world?.ships.find((x) => x.id === e.id);
            const rec = e.id === undefined ? undefined : this.meshes.get(e.id) as ShipRecord | undefined;
            this.explosions.ship(e.x, e.y, e.size, e.color, rec?.model?.body, s?.vx ?? 0, s?.vy ?? 0);
            this.spawnParticles(e.x, e.y, 160, '#ffb060', 260, 1.4);
            this.spawnParticles(e.x, e.y, 60, e.color, 200, 1.0);
            this.flash(e.x, e.y, e.size * 0.25, '#fff0d0', 0.18);
            this.shake = Math.max(this.shake, 14);
          } else if (e.what === 'blast') {
            // Bombs: a fireball and a shockwave as wide as the blast.
            this.explosions.small(e.x, e.y, Math.min(e.size, 90));
            this.explosions.wave(e.x, e.y, e.size, e.color, 0.5);
            this.spawnParticles(e.x, e.y, 30 + e.size * 0.3, e.color, e.size * 1.5, 0.6);
            this.flash(e.x, e.y, e.size * 0.5, e.color, 0.25);
            this.shake = Math.max(this.shake, Math.min(12, e.size / 20));
          } else if (e.what === 'mine') {
            this.explosions.small(e.x, e.y, e.size);
            this.spawnParticles(e.x, e.y, 40, '#bba98f', 90, 0.9);
            this.shake = Math.max(this.shake, 4);
          } else {
            this.spawnParticles(e.x, e.y, 50, '#bba98f', 90, 0.9);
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
        case 'phase': // a shot passing through a holo-field
          this.spawnParticles(e.x, e.y, 10, e.color, 70, 0.35);
          break;
        case 'drain':
          this.spawnParticles(e.x, e.y, 6, e.color, 50, 0.5);
          break;
        case 'tether':
          this.spawnParticles(e.x, e.y, 16, '#ffd27a', 110, 0.4);
          break;
        case 'snap':
          this.spawnParticles(e.x, e.y, 6, '#bbbbbb', 60, 0.3);
          break;
        case 'ram':
          this.spawnParticles(e.x, e.y, 70, '#ffd090', 220, 0.7);
          this.flash(e.x, e.y, 60, '#ffd090', 0.3);
          this.shake = Math.max(this.shake, 10);
          break;
        case 'well':
          this.explosions.wave(e.x, e.y, e.radius * 0.5, e.color, 0.5);
          break;
        case 'collapse':
          this.flash(e.x, e.y, 50, e.color, 0.35);
          this.spawnParticles(e.x, e.y, 40, e.color, 160, 0.5);
          break;
        case 'status':
          this.spawnParticles(e.x, e.y, 24, STATUS_COLORS[e.kind] ?? e.color, 110, 0.5);
          break;
        case 'improbable':
          // Something deeply unlikely just happened over there.
          this.flash(e.x, e.y, 90, '#ff9ae0', 0.35);
          this.spawnParticles(e.x, e.y, 60, e.kind === 'petunias' ? '#ff7ad8' : e.kind === 'tea' ? '#c89060' : e.color, 200, 0.8);
          break;
        case 'zone':
          this.explosions.wave(e.x, e.y, e.radius, e.color, 0.4);
          break;
        case 'subvert':
          this.spawnParticles(e.x, e.y, 14, e.color, 90, 0.4);
          this.flash(e.x, e.y, 18, e.color, 0.2);
          break;
        case 'transform': {
          const s = world.ships.find((sh) => sh.id === e.id);
          this.spawnParticles(e.x, e.y, 26, e.color, 120, 0.35, s?.vx ?? 0, s?.vy ?? 0);
          break;
        }
        case 'catch':
        case 'launch':
          this.spawnParticles(e.x, e.y, 8, e.color, 70, 0.3);
          break;
        case 'board':
          this.spawnParticles(e.x, e.y, 20, '#ffb060', 100, 0.5);
          break;
        case 'dock':
          this.spawnParticles(e.x, e.y, 10, e.color, 50, 0.5);
          this.spawnParticles(e.x, e.y, 6 + e.crew * 3, '#7dff8a', 60, 0.6);
          break;
        case 'cloak':
        case 'decloak':
          this.spawnParticles(e.x, e.y, 30, e.type === 'cloak' ? e.color : '#88ffcc', 90, 0.5);
          break;
        case 'buff': {
          const s = world.ships.find((sh) => sh.id === e.id);
          if (s) this.spawnParticles(s.x, s.y, 20, e.color, 100, 0.4);
          break;
        }
        case 'beam': {
          const m = new THREE.Mesh(this.geo.beam, new THREE.MeshBasicMaterial({ color: hot(e.color, 3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
          m.position.set(e.x, e.y, 6);
          m.rotation.z = e.angle;
          m.scale.set(e.length, e.width, e.width);
          this.root.add(m);
          const follow = e.arc ? null : this.beamAnchor(e, world);
          this.effects.push({ obj: m, t: 0, duration: e.duration * 2, update: (k) => {
            m.material.opacity = 1 - k; m.scale.y = e.width * (1 - k * 0.7);
            follow?.(m);
          } });
          this.spawnParticles(e.x + Math.cos(e.angle) * e.length, e.y + Math.sin(e.angle) * e.length, 6, e.color, 80, 0.3);
          break;
        }
      }
    }
  }

  /**
   * A beam's fading afterglow outlives the step that fired it, and the ship
   * keeps moving (often sideways to the beam). This keeps the beam's root on
   * the same spot of the hull: it moves and turns with the ship, while the
   * beam keeps pointing where it was fired, so it still shows what it hit.
   */
  beamAnchor(e: { x: number; y: number; owner: number }, world: World): ((m: THREE.Object3D) => void) | null {
    const s = world.ships.find((sh) => sh.id === e.owner);
    if (!s) return null;
    const ox = wrapDelta(e.x - s.x, this.W), oy = wrapDelta(e.y - s.y, this.H);
    const a0 = s.angle;
    return (m) => {
      if (!s.alive) return;
      const da = s.angle - a0, c = Math.cos(da), sn = Math.sin(da);
      m.position.x = s.x + ox * c - oy * sn;
      m.position.y = s.y + ox * sn + oy * c;
    };
  }

  // ---------------------------------------------------------------- sync

  material(color: Color, kind: 'glow' | 'solid'): THREE.MeshBasicMaterial | THREE.MeshStandardMaterial {
    const key = `${kind}:${color}`;
    if (!this.matCache.has(key)) {
      this.matCache.set(key, kind === 'glow'
        ? new THREE.MeshBasicMaterial({ color: hot(color), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
        : new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, flatShading: true, roughness: 0.4, metalness: 0.6 }));
    }
    return this.matCache.get(key)!;
  }

  makeMesh(e: Drawable): ShipRecord | WellRecord | ZoneRecord | AsteroidRecord | DecoyRecord | MeshRecord {
    if (e.kind === 'ship') {
      const model = buildShipModel(e.cfg) as ShipView;
      const r: Partial<GameConfig['render']> = this.game.render ?? {};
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
      const tether = new THREE.Mesh(this.geo.beam, new THREE.MeshStandardMaterial({ color: '#8a8070', roughness: 0.5, metalness: 0.8 }));
      tether.visible = false;
      this.root.add(tether);
      return { obj: model.root, model, tractor, tether, extra: [tractor, tether] } satisfies ShipRecord;
    }
    if (e.kind === 'well') {
      // A gravity well: a black core inside swirling rings of the charge's color.
      const g = new THREE.Group();
      const core = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.85, depthWrite: false }));
      core.scale.setScalar(14);
      g.add(core);
      const rings = [0.12, 0.24, 0.4].map((k, i) => {
        const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48, 1, 0, Math.PI * 1.3), new THREE.MeshBasicMaterial({ color: hot(e.color, 1.4 - i * 0.35), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        m.scale.setScalar(e.radius * k);
        m.rotation.z = i * 2;
        g.add(m);
        return m;
      });
      g.position.z = 1;
      this.root.add(g);
      return { obj: g, rings } satisfies WellRecord;
    }
    if (e.kind === 'zone') {
      // A psionic storm: a churning disc of light with lightning flicking about inside.
      const g = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: hot(e.color, 0.6), transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false }));
      const edge = new THREE.Mesh(this.geo.ring, new THREE.MeshBasicMaterial({ color: hot(e.color, 1.6), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      g.add(disc, edge);
      g.scale.setScalar(e.radius);
      g.position.z = 1;
      this.root.add(g);
      return { obj: g, disc, edge } satisfies ZoneRecord;
    }
    if (e.kind === 'wall') {
      const m = new THREE.Mesh(this.geo.beam, this.material(e.color, 'glow'));
      m.rotation.z = Math.atan2(e.dy, e.dx);
      m.scale.set(Math.hypot(e.dx, e.dy) + 2, 4, 10);
      this.root.add(m);
      return { obj: m };
    }
    if (e.kind === 'asteroid') {
      const rng = makeRng(e.id * 7919);
      const color = new THREE.Color(this.theme.asteroidColor).multiplyScalar(0.75 + rng() * 0.4);
      const m = buildAsteroid(e.id * 7919 + 1, color, e.r) as SolidMesh;
      m.scale.setScalar(e.r);
      this.root.add(m);
      return { obj: m, baseColor: color.clone(), spin: new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(), spinRate: 0.3 + rng() * 1.2 } satisfies AsteroidRecord;
    }
    if (e.kind === 'drone' && e.type === 'decoy') {
      // A decoy is a see-through copy of the ship that launched it.
      const model = buildShipModel(e.owner.cfg);
      model.root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const mat = (o.material as THREE.Material).clone();
        mat.transparent = true;
        mat.opacity = Math.min(mat.opacity ?? 1, 0.55);
        mat.depthWrite = false;
        o.material = mat;
      });
      model.shield.visible = false;
      this.root.add(model.root);
      return { obj: model.root, decoy: model } satisfies DecoyRecord;
    }
    if (e.kind === 'drone') {
      const { obj, anim } = buildDrone(e.type, e.color, e.owner.cfg.model);
      obj.scale.setScalar(e.r);
      this.root.add(obj);
      return { obj, anim };
    }
    // Projectile: a detailed model where the look has one, else a glowing bolt.
    const prop = buildProjectile(e.look, e.color, e.owner.cfg.model);
    if (prop) {
      prop.obj.scale.setScalar(e.r * (PROJECTILE_SCALE[e.look] ?? 1));
      this.root.add(prop.obj);
      return prop;
    }
    const m = new THREE.Mesh(this.geo.bolt, this.material(e.color, 'glow'));
    m.scale.set(e.r * 3, e.r, e.r);
    this.root.add(m);
    return { obj: m };
  }

  sync(world: World, frameDt: number): void {
    const live = new Set<number>();
    const all: Drawable[] = [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones, ...(world.wells ?? []), ...(world.zones ?? []), ...(world.walls ?? [])];
    for (const e of all) {
      live.add(e.id);
      let found = this.meshes.get(e.id);
      if (!found) { found = this.makeMesh(e); this.meshes.set(e.id, found); }
      const rec = found;
      rec.obj.position.set(e.x, e.y, 0);
      if (e.kind === 'ship') {
        const rec = found as ShipRecord;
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
        m.update(world.time, e);
        const cloaked = e.cloak > 0;
        // A holo-field makes the ship shimmer in and out of view.
        const phasing = (e.buff?.ab.evadeChance ?? 0) > 0 && Math.sin(world.time * 53 + e.id) > 0.55;
        m.body.visible = !cloaked && !phasing;
        if (m.ring) m.ring.material.opacity = cloaked ? 0.18 + 0.08 * Math.sin(world.time * 12) : 0.55;
        // Charging beam or held charge shot: a glow at the nose that grows until it fires.
        m.charge.visible = !!(e.charging || e.holdCharge);
        if (e.charging) {
          const k = 1 - e.charging.t / e.charging.ab.chargeTime;
          m.charge.material.color.copy(hot(e.charging.ab.color, 3));
          m.charge.scale.setScalar(0.15 + k * 0.45);
        } else if (e.holdCharge) {
          const k = e.holdCharge.t / e.holdCharge.ab.holdCharge!.maxTime;
          m.charge.material.color.copy(hot(e.holdCharge.ab.color, 3));
          m.charge.scale.setScalar((0.15 + k * 0.4) * (k >= 1 ? 1 + 0.12 * Math.sin(world.time * 40) : 1));
        }
        // Jump spool, active buff or a status effect: a pulsing halo.
        const status = STATUS_ORDER.find((k) => (e.status?.[k] ?? 0) > 0);
        const halo: { color?: Color } | null | undefined = e.spool ? e.spool.ab : e.buff ? e.buff.ab : e.invuln > 0 ? e.cfg.secondary : status ? { color: STATUS_COLORS[status] } : null;
        if (status === 'shutdown' && this.rng() < 0.3) this.spawnParticles(e.x + (this.rng() - 0.5) * e.r, e.y + (this.rng() - 0.5) * e.r, 1, '#9fd8ff', 120, 0.2);
        m.halo.visible = !!halo;
        if (halo) {
          m.halo.material.color.set(halo.color ?? '#ffffff');
          const k = e.spool ? e.spool.t / Math.max(0.01, e.spool.ab.spoolTime) : 0.5 + 0.5 * Math.sin(world.time * 10);
          m.halo.scale.setScalar(e.spool ? 0.6 + k : 1 + 0.08 * k);
        }
        // Tractor beam toward the target, or a faint cone forward when it has none.
        const channel = e.alive ? e.channel : null;
        rec.tractor.visible = !!channel;
        if (channel && channel.damagePerSecond > 0) {
          // A held beam: a bright line out to whatever it is burning.
          rec.tractor.position.set(e.x + Math.cos(e.angle) * e.r, e.y + Math.sin(e.angle) * e.r, 6);
          rec.tractor.rotation.z = e.angle;
          rec.tractor.material.color.copy(hot(channel.color, 3));
          rec.tractor.material.opacity = 0.75 + 0.25 * Math.sin(world.time * 60);
          const w = channel.width ?? 4;
          rec.tractor.scale.set(e.channelLength, w * (0.8 + 0.3 * this.rng()), w);
          if (this.rng() < 0.5) this.spawnParticles(e.x + Math.cos(e.angle) * (e.r + e.channelLength), e.y + Math.sin(e.angle) * (e.r + e.channelLength), 1, channel.color, 80, 0.3);
        } else if (channel) {
          rec.tractor.material.color.set(channel.color);
          let len = channel.range, ang = e.angle;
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
        // Grapple line to whatever we hooked.
        const tether = e.alive ? e.tether : null;
        rec.tether.visible = !!tether;
        if (tether) {
          const t = tether.target;
          const dx = wrapDelta(t.x - e.x, this.W), dy = wrapDelta(t.y - e.y, this.H);
          const len = Math.hypot(dx, dy);
          rec.tether.position.set(e.x, e.y, 1);
          rec.tether.rotation.z = Math.atan2(dy, dx);
          // Taut lines are thin, slack ones a little thicker.
          rec.tether.scale.set(len, len >= tether.length - 1 ? 3 : 4, 3);
        }
        rec.model.shield.visible = e.shield > 0;
        if (e.shield > 0) rec.model.shield.material.opacity = 0.2 + 0.15 * Math.sin(world.time * 30);
        if (e.thrusting && !cloaked && this.rng() < 0.5) {
          const bx = e.x - Math.cos(e.angle) * e.r * 1.1, by = e.y - Math.sin(e.angle) * e.r * 1.1;
          this.spawnParticles(bx, by, 1, e.cfg.model.engine, 30, 0.35, -Math.cos(e.angle) * 80 + e.vx, -Math.sin(e.angle) * 80 + e.vy);
        }
      } else if (e.kind === 'asteroid') {
        const rec = found as AsteroidRecord;
        rec.obj.rotateOnAxis(rec.spin, rec.spinRate * frameDt);
        // Damage feedback: flash hot when hit, darken and crumble as hp drops.
        if (rec.lastHp !== undefined && e.hp < rec.lastHp) {
          rec.flash = 0.15;
          this.spawnParticles(e.x, e.y, 6 + 3 * (rec.lastHp - e.hp), '#b8a890', 70, 0.5);
        }
        rec.lastHp = e.hp;
        rec.flash = Math.max(0, (rec.flash ?? 0) - frameDt);
        const health = Math.max(0, e.hp / (e.maxHp ?? e.hp));
        const mat = rec.obj.material;
        mat.color.copy(rec.baseColor).multiplyScalar(0.55 + 0.45 * health);
        mat.emissive.set(rec.flash > 0 ? '#ff8a40' : '#000000');
        mat.emissiveIntensity = rec.flash > 0 ? rec.flash / 0.15 : 0;
        rec.obj.scale.setScalar(e.r * (0.85 + 0.15 * health));
      } else if (e.kind === 'well') {
        const rec = found as WellRecord;
        const k = Math.max(0, e.t / e.duration);
        rec.rings.forEach((r, i) => { r.rotation.z += frameDt * (6 - i * 1.5); r.material.opacity = 0.5 * Math.min(1, k * 4); });
        // Matter spiralling in from the edge of its pull.
        for (let n = 0; n < 2; n++) {
          const a = this.rng() * Math.PI * 2, d = e.radius * (0.35 + 0.4 * this.rng());
          const v = 90 + 60 * this.rng();
          this.spawnParticles(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, 1, e.color, 5, d / v, -Math.cos(a) * v - Math.sin(a) * v * 0.6, -Math.sin(a) * v + Math.cos(a) * v * 0.6);
        }
        rec.obj.scale.setScalar(0.6 + 0.4 * Math.min(1, (e.duration - e.t) * 4) * (k < 0.15 ? k / 0.15 : 1));
      } else if (e.kind === 'zone') {
        const rec = found as ZoneRecord;
        const k = Math.max(0, e.t / e.duration);
        rec.edge.rotation.z += frameDt * 1.5;
        rec.disc.material.opacity = 0.12 + 0.08 * Math.sin(world.time * 23 + e.id) * Math.sin(world.time * 7);
        rec.obj.scale.setScalar(e.radius * Math.min(1, (e.duration - e.t) * 6) * (k < 0.1 ? k / 0.1 : 1));
        if (this.rng() < 0.6) {
          // Lightning flickering about inside the storm.
          const a = this.rng() * Math.PI * 2, d = e.radius * Math.sqrt(this.rng());
          this.spawnParticles(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, 3, e.color, 160, 0.15);
        }
      } else if (e.kind === 'wall') {
        const k = e.t / e.duration;
        rec.obj.position.set(e.x, e.y, 2);
        rec.obj.scale.y = 4 * (k < 0.25 ? k / 0.25 : 1);
      } else if ('decoy' in rec) {
        const { decoy } = rec as DecoyRecord;
        rec.obj.rotation.set(0, 0, e.angle);
        decoy.update(world.time);
        for (const f of decoy.flames) f.scale.set(1, 0.6 + this.rng() * 0.3, 1);
        rec.obj.visible = Math.sin(world.time * 31 + e.id) > -0.85; // a faint flicker gives it away
      } else if (e.kind === 'projectile' && e.look === 'mine') {
        rec.obj.rotation.z += frameDt * 2;
        rec.obj.scale.setScalar(e.r * (1 + 0.15 * Math.sin(world.time * 8 + e.id)));
      } else {
        rec.obj.rotation.set(0, 0, e.angle);
      }
      if (rec.anim) animateParts(rec.anim, world.time, frameDt, e.id);
    }
    for (const [id, rec] of this.meshes) {
      if (!live.has(id)) {
        this.root.remove(rec.obj);
        for (const x of rec.extra ?? []) this.root.remove(x);
        if ('spin' in rec) (rec as AsteroidRecord).obj.geometry.dispose();
        this.meshes.delete(id);
      }
    }
  }

  updateParticles(dt: number): void {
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

  updateEffects(dt: number): void {
    this.explosions.update(dt);
    this.effects = this.effects.filter((fx) => {
      fx.t += dt;
      const k = Math.min(1, fx.t / fx.duration);
      fx.update(k);
      if (k >= 1) { this.root.remove(fx.obj); fx.obj.material.dispose(); return false; }
      return true;
    });
  }

  /** Remove everything that belongs to a match (call before starting a new one). */
  reset(): void {
    for (const rec of this.meshes.values()) { this.root.remove(rec.obj); for (const x of rec.extra ?? []) this.root.remove(x); }
    this.meshes.clear();
    for (const fx of this.effects) this.root.remove(fx.obj);
    this.effects = [];
    this.explosions.clear();
    for (const d of this.pData) d.life = 0;
  }

  // ---------------------------------------------------------------- draw

  render(world: World | null | undefined, frameDt: number): void {
    this.buildTheme();
    if (world) {
      this.handleEvents(world.drainEvents(), world);
      this.sync(world, frameDt);
    }
    this.updateParticles(frameDt);
    this.updateEffects(frameDt);
    this.fadeIns = this.fadeIns.filter((f) => {
      f.t = Math.min(1, f.t + frameDt / 0.6);
      f.material.opacity = f.opacity * f.t;
      return f.t < 1;
    });
    const spin = ((this.theme.planet.rotationSpeed ?? 6) * Math.PI / 180) * frameDt;
    this.planetMesh.rotation.y += spin;
    if (this.cloudMesh) this.cloudMesh.rotation.y += spin * 1.35;
    this.time += frameDt;
    if (this.starMaterial) this.starMaterial.uniforms.time.value = this.time;

    this.updateCamera(world, frameDt);
    this.shake *= Math.pow(0.02, frameDt);
    const sx = (this.rng() - 0.5) * this.shake, sy = (this.rng() - 0.5) * this.shake;
    const height = this.view.h / 2 / Math.tan((this.fov * Math.PI) / 360);
    this.camera.position.set(this.view.x + sx, this.view.y + sy, height);
    this.camera.lookAt(this.view.x + sx, this.view.y + sy, 0);
    // Stars drift slowly with the camera for a hint of parallax.
    this.bgCamera.position.set(this.view.x * 0.08, this.view.y * 0.08, 1000);
    this.bgCamera.lookAt(this.view.x * 0.08, this.view.y * 0.08, 0);

    this.composer.render(frameDt);
  }

  /** Called by the composer's first pass. */
  drawScenes(): void {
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
