// three.js view of a World. The simulation never knows this exists: each frame
// we give each entity a view (src/views) that follows it, and turn sim events
// into effects.
//
// Wraparound is drawn by rendering the world up to nine times, seen from one arena
// width/height away in each direction, so ships crossing an edge appear on both sides;
// copies too far from the view to show anything are skipped.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { prepareSurfaces, type ShipModel } from './models.ts';
import { jobsInFlight } from './texture-jobs.ts';
import { forgetKept, freeMaterial, keepShadersOf, markShared } from './dispose.ts';
import { Explosions } from './explosions.ts';
import { ParticlePool, type Particle } from './particle-pool.ts';
import { AbilityFx } from './fx/auras.ts';
import { Pulses } from './fx/fields.ts';
import { instantBeam, type FxHost } from './fx/beams.ts';
import { ShipYard } from './ship-yard.ts';
import { drawables, makeView, hot, STATUS_COLORS, type Drawable, type EntityView, type GlowMesh, type ShipView, type SolidMesh } from './views/index.ts';
import { starView, blackHoleView, type BodyView } from './fx/bodies.ts';
import { planetTextures, atmosphereMaterial, nebulaTexture, nebulaFullness, galaxyTexture, GALAXY_TYPES, glowSprite } from './textures.ts';
import { rollTheme, type Theme } from './theme.ts';
import { makeRng, type Rng } from './util.ts';
import { Arena } from './arena.ts';
import { cameraConfig, follow, frameShips, maxViewHeight, screenSpots, type Spot } from './framing.ts';
import { FULL_TURN, angularRadius, fromDegrees, times, toDegrees } from './angles.ts';
import type { Ship, SimEvent, World } from './sim.ts';
import type { CameraConfig, Color, GameConfig, QualityConfig } from './types.ts';
import { rampUp } from './curves.ts';
import { ShaderGate } from './shader-gate.ts';

/** The browser can't draw 3D graphics, whatever the config says. */
export class NoWebGLError extends Error {}

/** A WebGL context on `canvas`. Throws a NoWebGLError if the browser has none to give. */
function openGpu(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  try {
    // No antialiasing on the canvas itself: everything reaches it through the
    // composer's last pass, one flat picture with no edges to smooth (the
    // arena's edges are smoothed in the composer's buffer: quality.multisample).
    return new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: false });
  } catch (cause) {
    throw new NoWebGLError('This browser can\'t show 3D graphics (WebGL 2), which the game needs. Turn on hardware acceleration in the browser\'s settings and restart it, or try another browser.', { cause });
  }
}

/** A short-lived mesh (beam, flash, ring); `update` gets 0..1 through its life. */
interface Effect { obj: THREE.Object3D; t: number; duration: number; update: (k: number) => void; dispose?: () => void }

interface Spark extends Particle { max: number; vx: number; vy: number; r: number; g: number; b: number }

/** What the picture is cleared to: the deep blue behind the sky. */
const CLEAR_COLOR = '#020309';
const MAX_PARTICLES = 4000;
/** The most stars, and galaxies of each kind, drawn whatever the config asks for: an online host's could freeze the page. */
const MAX_STARS = 50_000, MAX_GALAXIES = 100;
/** How far from its position a particle's glow can reach (its sprite is 9 across). */
const PARTICLE_REACH = 9;

/** Free the GPU side (geometry, materials, textures) of everything under obj. */
function disposeTree(obj: THREE.Object3D): void {
  type WithMaps = THREE.Material & { map?: THREE.Texture | null; emissiveMap?: THREE.Texture | null; uniforms?: Record<string, THREE.IUniform> };
  obj.traverse((node) => {
    const o = node as Partial<THREE.Mesh>;
    o.geometry?.dispose();
    const mats = (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) as WithMaps[];
    for (const m of mats) {
      // Cached materials (shot and drone models) go on into the next renderer.
      if (m.userData.shared) continue;
      // Let go of the pictures too, in case the material is kept for its shader.
      for (const k of ['map', 'emissiveMap'] as const) if (m[k]) { m[k].dispose(); m[k] = null; }
      // The star material and sprite are shared across matches.
      if (m.uniforms?.map?.value) continue;
      freeMaterial(m);
    }
  });
}

/**
 * How to draw on this device: game.json render.quality.low on phones and
 * tablets, whose GPUs can't fill a high-density screen through bloom and
 * multisampling at a steady frame rate, and .high elsewhere (or whichever one there is). ?quality=low or
 * ?quality=high in the address forces either.
 */
function drawSettings(game: GameConfig): QualityConfig & { lowPower: boolean } {
  const q = new URLSearchParams(location.search).get('quality');
  const lowPower = q ? q === 'low' : window.matchMedia('(pointer: coarse)').matches;
  const { low, high } = game.render.quality;
  return { lowPower, ...(lowPower ? low ?? high : high ?? low) };
}

/** The longest thing drawn out from a ship (a beam), so a copy of the arena just out of view still shows it. */
const WRAP_MARGIN = 1300;

/** The camera layer for what is drawn only into the baked sky (see Renderer.bakeSky). */
const BAKE_LAYER = 1;
/** How far in front of the background camera the baked sky hangs: about where the clouds were. */
const SKY_DISTANCE = 1750;
/** The baked sky's height in pixels. The clouds are soft (512 pixels each across more than the whole view), so this loses nothing. */
const SKY_PIXELS = 512;
/** How far the background camera drifts for each unit the arena's camera moves, for a hint of parallax. */
const SKY_DRIFT = 0.08;

/** What one renderer hands the next: see Renderer.handOver. */
interface Gpu { gl: THREE.WebGLRenderer; environment: THREE.Texture | null }

/** Composer pass that draws the background, then the world once per copy in view, for wraparound. */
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
  arena: Arena;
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
  revealCloaked: ReadonlySet<number> = new Set();
  /** Where the camera is for the middle copy of the arena, while the copies are drawn. */
  cameraAt = new THREE.Vector3();
  aspect = 1;
  bgScene = new THREE.Scene();
  scene = new THREE.Scene();
  root = new THREE.Group();
  composer: EffectComposer;
  /** Builds new shaders ahead of the frame that draws them. */
  shaders: ShaderGate;
  bloomPass: UnrealBloomPass;
  /** Drawing with game.json render.quality.low (a phone or tablet). */
  lowPower: boolean;
  explosions: Explosions;
  /** Ability looks on and around ships (src/fx/auras.ts). */
  abilityFx!: AbilityFx;
  pulses: Pulses;
  /** Ship models built ahead of the match that needs them. */
  shipYard = new ShipYard();
  /** Entity id -> the view that draws it (src/views). */
  views = new Map<number, EntityView<Drawable>>();
  /** Short-lived meshes (beams, flashes). */
  effects: Effect[] = [];
  /** The sky's clouds. They are only ever drawn into the sky picture. */
  nebulas: THREE.Mesh[] = [];
  /** The clouds blended into one picture, and the one plane that shows it (see bakeSky). */
  skyTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  skyCamera = new THREE.PerspectiveCamera();
  sky = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    // Added to what is behind it as it stands: the clouds' own transparency is already in the picture's colours.
    map: this.skyTarget.texture, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }));
  /** The screen shape the sky picture was last taken for (0: not yet, for this sky). */
  skyAspect = 0;
  /** A cloud has arrived or changed brightness since the picture was taken. */
  skyStale = false;
  onContextRestored: () => void;
  /** Nebulas fading in after their textures arrive. */
  fadeIns: { material: THREE.MeshBasicMaterial; opacity: number; t: number }[] = [];
  geo: { bolt: THREE.SphereGeometry; beam: THREE.BoxGeometry; flash: THREE.SphereGeometry; ring: THREE.RingGeometry };
  matCache = new Map<string, THREE.MeshBasicMaterial | THREE.MeshStandardMaterial>();
  onResize: () => void;
  /** Fires when the screen's pixel density stops being what it was at the last `resize` (null: none yet). */
  densityChange: MediaQueryList | null = null;
  /** The most pixels drawn per CSS pixel each way, however dense the screen (quality.maxPixelRatio). */
  maxPixelRatio: number;
  theme!: Theme;
  themeKey?: string;
  /** The theme buildTheme() last checked. */
  builtTheme?: Theme;
  bgGroup?: THREE.Group;
  starMaterial?: THREE.ShaderMaterial;
  centralBodyHolder?: THREE.Group;
  /** What turns at the central body's rotationSpeed: a planet's surface, a star's, a black hole's horizon. */
  centralBodyMesh!: THREE.Object3D;
  cloudMesh: SolidMesh | null = null;
  /** A star's or black hole's animated look (src/fx/bodies.ts); null for a planet. */
  bodyView: BodyView | null = null;
  /** Whether prepare() has run. */
  prepared = false;
  /** The dashed ring marking the central body's slingshot zone (turns slowly). */
  slingRing: THREE.Mesh | null = null;
  // Particles: positions and colors, MAX_PARTICLES of each, and the pool that keeps the live ones in front.
  pPos!: Float32Array;
  pCol!: Float32Array;
  particles!: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  pool!: ParticlePool<Spark>;
  rng!: Rng;

  /** `gpu`: a GPU context and environment map handed over by an earlier renderer (see handOver). */
  constructor(canvas: HTMLCanvasElement, game: GameConfig, gpu?: Gpu) {
    this.game = game;
    this.arena = new Arena(game.arena.width, game.arena.height);
    this.canvas = canvas;

    this.gl = gpu?.gl ?? openGpu(canvas);
    keepShadersOf(this.gl);
    const draw = drawSettings(game);
    this.maxPixelRatio = draw.maxPixelRatio;
    this.gl.autoClear = false;
    this.gl.setClearColor(CLEAR_COLOR);
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 0.9;
    this.sprite = glowSprite();

    const fov = game.render?.cameraFov ?? 32;
    this.fov = fov;
    this.camCfg = cameraConfig(game);
    this.camera = new THREE.PerspectiveCamera(fov, this.arena.width / this.arena.height, 10, 20000);
    this.bgCamera = new THREE.PerspectiveCamera(fov, this.arena.width / this.arena.height, 10, 20000);
    this.bgCamera.position.set(0, 0, 1000);
    this.sky.visible = false;
    this.bgScene.add(this.sky);
    this.view = { x: 0, y: 0, h: this.arena.height };
    this.scene.add(this.root);
    // drawScenes draws the scene several times a frame with nothing in it
    // moving in between, so it places everything itself, once.
    this.scene.matrixWorldAutoUpdate = false;

    // Lighting: a warm key "sun", a cool rim from the opposite side, soft fill,
    // and a studio environment map so metal hulls catch highlights.
    this.scene.add(new THREE.HemisphereLight('#9fb4ff', '#1a1020', 0.45));
    const sun = new THREE.DirectionalLight('#fff1dc', 1.7);
    sun.position.set(-1, 1.2, 2);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight('#6fa8ff', 0.7);
    rim.position.set(1.2, -1, 0.6);
    this.scene.add(rim);
    // The environment map itself is built at the first drawn frame (see prepare).
    this.scene.environment = gpu?.environment ?? null;
    this.scene.environmentIntensity = 0.25;

    const bloom = { strength: 0.75, radius: 0.5, threshold: 0.82, ...(game.render?.bloom ?? {}) };
    this.lowPower = draw.lowPower;
    this.composer = new EffectComposer(this.gl, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: draw.multisample ? 4 : 0 }));
    this.composer.addPass(new WrapWorldPass(this));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), bloom.strength, bloom.radius, bloom.threshold);
    if (draw.bloom && bloom.strength > 0) this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // No theme yet: the first match (or the menu's demo) rolls its own, and the
    // first drawn frame builds it (buildTheme), falling back to the look seed 0
    // rolls if nothing set one.
    this.buildParticles();
    this.explosions = new Explosions(this.root, game, (...args) => this.spawnParticles(...args));
    this.pulses = new Pulses(this.root);
    this.shaders = new ShaderGate(this.gl);

    this.geo = {
      bolt: markShared(new THREE.SphereGeometry(1, 8, 6)),
      beam: markShared(new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0)),
      flash: markShared(new THREE.SphereGeometry(1, 16, 10)),
      ring: markShared(new THREE.RingGeometry(0.92, 1, 64)),
    };
    this.onResize = () => this.resize();
    this.resize();
    window.addEventListener('resize', this.onResize);
    // A GPU that was reset has lost what was drawn into textures, the sky picture and the environment
    // map, and three.js has forgotten its shaders and the clear colour: the next frame makes them again.
    this.onContextRestored = () => {
      this.skyStale = true;
      this.scene.environment = null;
      this.prepared = false;
      this.gl.setClearColor(CLEAR_COLOR);
      forgetKept();
    };
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  /**
   * Free this renderer's scenes but keep its GPU context and environment map
   * for the next one (online play swaps in a renderer for the host's config).
   * Building the environment map compiles big shaders, which takes over a
   * second on machines without a GPU, such as CI.
   */
  handOver(): Gpu {
    window.removeEventListener('resize', this.onResize);
    this.densityChange?.removeEventListener('change', this.onResize);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.explosions.clear();
    disposeTree(this.scene);
    disposeTree(this.bgScene);
    this.composer.dispose();
    this.bloomPass.dispose();
    this.skyTarget.dispose();
    return { gl: this.gl, environment: this.scene.environment };
  }

  // ---------------------------------------------------------------- setup

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.followDensity();
    this.gl.setSize(w, h);
    this.composer.setPixelRatio(this.gl.getPixelRatio());
    this.composer.setSize(w, h);
    this.aspect = w / h;
    this.camera.aspect = this.bgCamera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.bgCamera.updateProjectionMatrix();
  }

  /** Draw as finely as the screen shows (up to the quality's limit): it changes with the browser's zoom, or when the window moves to another screen. */
  followDensity(): void {
    const density = window.devicePixelRatio, ratio = Math.min(density, this.maxPixelRatio);
    if (ratio !== this.gl.getPixelRatio()) this.gl.setPixelRatio(ratio);
    if (this.starMaterial) this.starMaterial.uniforms.pixelRatio.value = ratio;
    // A new screen can come without a resize. The query matches only this density, so each change needs a new one.
    this.densityChange?.removeEventListener('change', this.onResize);
    this.densityChange = window.matchMedia(`(resolution: ${density}dppx)`);
    this.densityChange.addEventListener('change', this.onResize);
  }

  /** Texture jobs still being made in the workers: each changes the picture when it arrives. */
  get texturesPending(): number { return jobsInFlight(); }

  /**
   * Where each live ship, with its player ring and gauges, is on the screen as last drawn (the pause screen's dimming
   * leaves these clear). A cloaked ship has none unless it is drawn in full (`revealCloaked`): a clear circle would
   * show where it hides.
   */
  shipSpots(world: World): Spot[] {
    const ships = world.ships.flatMap((s) => {
      const view = this.views.get(s.id) as ShipView | undefined;
      const seen = s.cloak <= 0 || this.revealCloaked.has(s.id);
      return s.alive && seen && view ? [{ x: s.x, y: s.y, r: view.reach }] : [];
    });
    return screenSpots(this.arena, this.view, window.innerWidth, window.innerHeight, ships);
  }

  /** Largest visible height that never shows more than one copy of the arena. */
  maxViewHeight(): number {
    return maxViewHeight(this.arena, this.aspect);
  }

  /** Frame both ships (taking the short way across the wrap), easing toward the target. */
  updateCamera(world: World | null | undefined, dt: number, snap = false): void {
    const ships = world ? world.ships.filter((s) => s.alive) : [];
    follow(this.view, frameShips(this.arena, ships, this.camCfg, this.aspect), this.arena, this.camCfg, this.aspect, dt, snap);
  }

  /**
   * Dress the arena for a match: sky, central body and asteroid color come from the
   * match's theme (src/theme.ts), rolled from its seed. The sky and central body are
   * built at the next drawn frame (buildTheme), and only when the look changes,
   * since the textures take a moment to make: a world that is never drawn (a
   * demo replaced at once, online play with drawing off) costs nothing.
   */
  setTheme(theme: Theme): void {
    this.theme = theme;
  }

  /** Build the sky and central body for the current theme, at a drawn frame, if they don't match it yet. */
  buildTheme(): void {
    this.theme ??= rollTheme(this.game, 0);
    const theme = this.theme;
    if (theme === this.builtTheme) return; // the usual case: checked every frame
    this.builtTheme = theme;
    const key = JSON.stringify([theme.centralBody, theme.background]);
    if (key === this.themeKey) return;
    this.themeKey = key;
    this.buildBackground(theme.background);
    this.buildCentralBody(theme.centralBody);
  }

  buildBackground(bg: Theme['background']): void {
    const r: Partial<GameConfig['render']> = this.game.render ?? {};
    const rng = makeRng(bg.seed);
    if (this.bgGroup) { this.bgScene.remove(this.bgGroup); disposeTree(this.bgGroup); }
    const bgGroup = new THREE.Group();
    this.bgGroup = bgGroup;
    this.bgScene.add(bgGroup);
    this.nebulas = [];
    this.skyAspect = 0;

    // Nebulas: big soft planes, drawn into one picture of the sky (see bakeSky).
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
      m.layers.set(BAKE_LAYER);
      this.nebulas.push(m);
      nebulaTexture(pal, seed).then((map) => {
        if (this.bgGroup !== bgGroup) { map.dispose(); return; } // the sky changed meanwhile
        material.map = map;
        material.needsUpdate = true;
        m.visible = true;
        this.fadeIns.push({ material, opacity: pl.o * Math.min(1, 0.7 / full), t: 0 });
      }, (err) => console.error('Could not make a nebula texture', err));
      m.position.set(pl.x + (rng() - 0.5) * 400, pl.y + (rng() - 0.5) * 300, pl.z);
      m.rotation.z = rng() * FULL_TURN;
      bgGroup.add(m);
    });

    // Distant galaxies: every type at least once, then random picks, each with its
    // own tint, size, tilt and spin. A sprinkle of tiny far-off smudges behind them.
    const tints = ['#bcd4ff', '#ffd2b0', '#d8c4ff', '#b8fff0', '#ffe9c4', '#c4dcff'];
    const count = Math.min(MAX_GALAXIES, r.galaxyCount ?? 8);
    const gseed = Math.floor(rng() * 10000);
    for (let i = 0; i < count + Math.min(MAX_GALAXIES, r.distantGalaxyCount ?? 14); i++) {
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
    const n = Math.min(MAX_STARS, r.starCount ?? 1500);
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n);
    const temps = ['#9bb0ff', '#cad7ff', '#f8f7ff', '#fff4ea', '#ffd2a1', '#ffcc6f'];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rng() - 0.5) * 2200;
      pos[i * 3 + 1] = (rng() - 0.5) * 1400;
      pos[i * 3 + 2] = -rng() * 450;
      const c = new THREE.Color(temps[Math.floor(rng() * temps.length)]).multiplyScalar(0.5 + rng() * 0.6);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      size[i] = rng() < 0.03 ? 5 + rng() * 4 : 1.2 + Math.pow(rng(), 3) * 3;
      phase[i] = rng() * FULL_TURN;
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

  /**
   * Blend the sky's clouds into one picture. They are big soft sheets that
   * each cover most of the screen, so drawing them one over the other every
   * frame would fill the screen seven times before anything in the arena is
   * drawn; the picture fills it once. It is taken from the middle of the
   * arena, a little wider than the view so it still covers it wherever the
   * camera drifts, and taken again when a cloud arrives or fades in, when the
   * window changes shape, and after the GPU was reset.
   */
  bakeSky(): void {
    if (!this.nebulas.length || !Number.isFinite(this.aspect) || this.aspect <= 0) return;
    if (!this.skyStale && this.skyAspect === this.aspect) return;
    const gl = this.gl, cam = this.skyCamera;
    // Half the view at the picture's distance, plus as far as the background camera can drift.
    const halfH = SKY_DISTANCE * Math.tan(fromDegrees(this.fov) / 2);
    const h = halfH + (this.arena.height / 2) * SKY_DRIFT, w = halfH * this.aspect + (this.arena.width / 2) * SKY_DRIFT;
    cam.fov = toDegrees(times(angularRadius(h, SKY_DISTANCE), 2));
    cam.aspect = w / h;
    cam.near = this.bgCamera.near;
    cam.far = this.bgCamera.far;
    cam.position.set(0, 0, this.bgCamera.position.z);
    cam.updateProjectionMatrix();
    cam.layers.set(BAKE_LAYER);
    this.skyTarget.setSize(Math.round((SKY_PIXELS * w) / h), SKY_PIXELS);

    const before = gl.getRenderTarget(), color = gl.getClearColor(new THREE.Color()), alpha = gl.getClearAlpha();
    gl.setRenderTarget(this.skyTarget);
    gl.setClearColor('#000000', 1);
    gl.clear();
    gl.render(this.bgScene, cam);
    // Back to where we were first: three.js fits the clear colour to whatever is being drawn into when it is set.
    gl.setRenderTarget(before);
    gl.setClearColor(color, alpha);

    this.sky.scale.set(2 * w, 2 * h, 1);
    this.sky.position.z = this.bgCamera.position.z - SKY_DISTANCE;
    this.sky.visible = true;
    this.skyAspect = this.aspect;
    this.skyStale = false;
  }

  buildCentralBody(p: Theme['centralBody']): void {
    const at = this.game.centralBody;
    if (this.centralBodyHolder) { this.root.remove(this.centralBodyHolder); disposeTree(this.centralBodyHolder); }
    const holder = new THREE.Group();
    holder.position.set(at.x, at.y, 0);
    this.cloudMesh = null;
    this.bodyView = null;
    if (p.kind === 'planet') {
      this.buildPlanet(p, holder);
    } else {
      this.bodyView = p.kind === 'star' ? starView(p) : blackHoleView(p);
      holder.add(this.bodyView.obj);
      this.centralBodyMesh = this.bodyView.spin;
    }
    const atmoColor = p.atmosphereColor ?? '#6ab8ff';

    // The slingshot zone: inside this dashed ring, thrust may pass top speed.
    const sling = at.slingshot && at.slingshot.radiusMultiplier > 0 ? at.slingshot.radiusMultiplier : 0;
    this.slingRing = null;
    if (sling) {
      const r = p.radius * sling, dashes = 48, mat = new THREE.MeshBasicMaterial({ color: atmoColor, transparent: true, opacity: 0.22, depthWrite: false });
      const dash = FULL_TURN / dashes;
      // One shape for all the dashes: one draw, and it reaches the GPU whole
      // (as separate meshes, each dash was uploaded only once it came into view).
      const parts = Array.from({ length: dashes }, (_, i) => new THREE.RingGeometry(r - 1.2, r + 1.2, 6, 1, i * dash, dash * 0.55));
      const ring = new THREE.Mesh(mergeGeometries(parts), mat);
      for (const g of parts) g.dispose();
      ring.position.z = -p.radius;
      holder.add(ring);
      this.slingRing = ring;
    }

    if (this.game.render?.showGravityRings) {
      // Ring spacing follows the body's size; brightness hints at its pull.
      const pull = Math.min(1.6, Math.max(0.6, p.mass / at.mass));
      for (const k of [2, 3.2, 4.6]) {
        if (sling && Math.abs(k - sling) < 0.5) continue; // the dashed slingshot ring stands in for it (by default the outer one)
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(p.radius * k - 0.6, p.radius * k + 0.6, 128),
          new THREE.MeshBasicMaterial({ color: atmoColor, transparent: true, opacity: (0.16 / k) * pull, depthWrite: false }),
        );
        ring.position.z = -p.radius;
        holder.add(ring);
      }
    }
    this.centralBodyHolder = holder;
    this.root.add(holder);
  }

  /** A planet: a textured sphere (made in workers), clouds, and its atmosphere. */
  buildPlanet(p: Theme['centralBody'], holder: THREE.Group): void {
    const tilt = new THREE.Group();
    tilt.rotation.x = 0.45;
    tilt.rotation.y = 0.2;
    const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, envMapIntensity: 0.15 });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 96, 64), material);
    // The surface is made in workers: until it arrives only the atmosphere shows (a moment at most).
    mesh.visible = false;
    tilt.add(mesh);
    this.centralBodyMesh = mesh;
    planetTextures(p).then(({ surface, clouds, emissive }) => {
      if (this.centralBodyHolder !== holder) { surface.dispose(); clouds?.dispose(); emissive?.dispose(); return; } // a newer body replaced this one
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
  }

  buildParticles(): void {
    const g = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pCol = new Float32Array(MAX_PARTICLES * 3);
    // (Dynamic: rewritten every frame.)
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.particles = new THREE.Points(g, new THREE.PointsMaterial({
      size: 9, map: this.sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    }));
    this.particles.visible = false;
    this.root.add(this.particles);
    this.pool = new ParticlePool(MAX_PARTICLES, () => ({ life: 0, max: 1, x: 0, y: 0, vx: 0, vy: 0, r: 0, g: 0, b: 0 }));
    this.rng = makeRng(99);
    this.abilityFx = new AbilityFx(this.root, this.spawnParticles.bind(this), this.arena);
  }

  // ---------------------------------------------------------------- effects

  spawnParticles(x: number, y: number, count: number, color: Color, speed: number, life: number, baseVx = 0, baseVy = 0): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < Math.min(count, MAX_PARTICLES); i++) {
      const d = this.pool.add();
      const a = this.rng() * FULL_TURN;
      const s = speed * (0.2 + this.rng() * 0.8);
      d.vx = baseVx + Math.cos(a) * s;
      d.vy = baseVy + Math.sin(a) * s;
      d.max = d.life = life * (0.5 + this.rng() * 0.5);
      const v = 0.7 + this.rng() * 0.3;
      d.r = c.r * v * 1.8; d.g = c.g * v * 1.8; d.b = c.b * v * 1.8;
      d.x = x;
      d.y = y;
    }
  }

  flash(x: number, y: number, radius: number, color: Color, duration: number): void {
    const m = new THREE.Mesh(this.geo.flash, new THREE.MeshBasicMaterial({ color: hot(color, 2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(x, y, 8);
    m.scale.setScalar(radius * 0.3);
    this.root.add(m);
    this.effects.push({ obj: m, t: 0, duration, update: (k) => { m.scale.setScalar(radius * (0.3 + k)); m.material.opacity = 0.9 * (1 - k); } });
  }

  /** Shake the camera this hard, unless it is already shaking harder. It dies away by itself. */
  shakeAtLeast(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** Something blew up: a ship, a bomb, a mine or a rock. */
  explode(e: Extract<SimEvent, { type: 'explosion' }>, world: World): void {
    if (!e.debris) {
      // A ship breaks apart inside a fireball (see explosions.ts).
      const ship = world?.ships.find((x) => x.id === e.id);
      const view = e.id === undefined ? undefined : this.views.get(e.id) as ShipView | undefined;
      this.explosions.ship(e.x, e.y, e.size, e.color, view?.model?.body, ship?.vx ?? 0, ship?.vy ?? 0);
      this.spawnParticles(e.x, e.y, 160, '#ffb060', 260, 1.4);
      this.spawnParticles(e.x, e.y, 60, e.color, 200, 1.0);
      this.flash(e.x, e.y, e.size * 0.25, '#fff0d0', 0.18);
      this.shakeAtLeast(14);
    } else if (e.what === 'blast') {
      // Bombs: a fireball and a shockwave as wide as the blast.
      this.explosions.small(e.x, e.y, Math.min(e.size, 90));
      this.explosions.wave(e.x, e.y, e.size, e.color, 0.5);
      this.spawnParticles(e.x, e.y, 30 + e.size * 0.3, e.color, e.size * 1.5, 0.6);
      this.flash(e.x, e.y, e.size * 0.5, e.color, 0.25);
      this.shakeAtLeast(Math.min(12, e.size / 20));
    } else if (e.what === 'mine') {
      this.explosions.small(e.x, e.y, e.size);
      this.spawnParticles(e.x, e.y, 40, '#bba98f', 90, 0.9);
      this.shakeAtLeast(4);
    } else {
      // A rock breaking up.
      this.spawnParticles(e.x, e.y, 50, '#bba98f', 90, 0.9);
      this.flash(e.x, e.y, e.size, '#c8b8a0', 0.3);
      this.shakeAtLeast(3);
    }
  }

  /** Turn what happened in the simulation this frame into sparks, flashes, shockwaves and camera shake. */
  handleEvents(events: SimEvent[], world: World): void {
    this.abilityFx.handleEvents(events, world);
    for (const e of events) {
      switch (e.type) {
        case 'explosion':
          this.explode(e, world);
          break;
        case 'hit':
          this.spawnParticles(e.x, e.y, 10 + e.amount * 6, '#ffcf8a', 120, 0.45);
          this.shakeAtLeast(Math.min(6, e.amount * 1.5));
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
          if (this.abilityFx.blink(e, world)) break;
          this.spawnParticles(e.fromX, e.fromY, 40, e.color, 120, 0.6);
          this.spawnParticles(e.x, e.y, 40, e.color, 160, 0.6);
          this.flash(e.x, e.y, 40, e.color, 0.25);
          break;
        case 'pulse':
          this.pulses.spawn(e.x, e.y, e.radius, e.color, e.look);
          this.spawnParticles(e.x, e.y, 40, e.color, e.radius * 2, 0.4);
          break;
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
          this.shakeAtLeast(10);
          break;
        case 'well':
          this.explosions.wave(e.x, e.y, e.radius * 0.5, e.color, 0.5);
          break;
        case 'collapse':
          // The well snaps shut: a flash and a ring of light thrown back out.
          this.flash(e.x, e.y, 50, e.color, 0.35);
          this.explosions.wave(e.x, e.y, 120, e.color, 0.35);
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
        case 'flak':
          // A shell bursts: a flash, then shrapnel flying out through its cloud.
          this.flash(e.x, e.y, e.radius * 0.3, '#ffb060', 0.1);
          this.explosions.sparkBurst(e.x, e.y, 14, e.radius * 3, 0, 0);
          this.shakeAtLeast(1.5);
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
          const fx = instantBeam(this.fxHost, e);
          const follow = e.arc ? null : this.beamAnchor(e, world);
          this.effects.push({ ...fx, t: 0, update: (k) => { fx.update(k); follow?.(fx.obj); } });
          this.spawnParticles(e.x + Math.cos(e.angle) * e.length, e.y + Math.sin(e.angle) * e.length, 6, e.color, 80, 0.3);
          break;
        }
      }
    }
  }

  /** The view that draws an entity, made now if this is the first time it is asked for. */
  viewOf(e: Drawable): EntityView<Drawable> {
    let view = this.views.get(e.id);
    if (!view) { view = makeView(this, e); this.views.set(e.id, view); }
    return view;
  }
  modelOf(ship: Ship): ShipModel { return (this.viewOf(ship) as ShipView).model; }

  /** What the beam effects (src/fx/beams.ts) draw with. */
  get fxHost(): FxHost {
    return this._fxHost ??= { root: this.root, sprite: this.sprite, rng: () => this.rng(), particles: (...a) => this.spawnParticles(...a), arena: this.arena };
  }
  _fxHost?: FxHost;

  /**
   * A beam's fading afterglow outlives the step that fired it, and the ship
   * keeps moving (often sideways to the beam). This keeps the beam's root on
   * the same spot of the hull: it moves and turns with the ship, while the
   * beam keeps pointing where it was fired, so it still shows what it hit.
   */
  beamAnchor(e: { x: number; y: number; owner: number }, world: World): ((m: THREE.Object3D) => void) | null {
    const s = world.ships.find((sh) => sh.id === e.owner);
    if (!s) return null;
    const ox = this.arena.dx(s, e), oy = this.arena.dy(s, e);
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
      this.matCache.set(key, markShared(kind === 'glow'
        ? new THREE.MeshBasicMaterial({ color: hot(color), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
        : new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, flatShading: true, roughness: 0.4, metalness: 0.6 })));
    }
    return this.matCache.get(key)!;
  }

  /**
   * Bring the scene in line with the world: a view for everything in it (made
   * when the thing first appears), each moved to where its thing is and posed
   * for this frame, and the views of things that are gone taken away.
   */
  sync(world: World, frameDt: number): void {
    const live = new Set<number>();
    for (const e of drawables(world)) {
      live.add(e.id);
      const view = this.viewOf(e);
      view.obj.position.set(e.x, e.y, 0);
      view.update(e, world, frameDt);
    }
    for (const [id, view] of this.views) {
      if (!live.has(id)) { this.dropView(view); this.views.delete(id); }
    }
  }

  dropView(view: EntityView<Drawable>): void {
    this.root.remove(view.obj);
    view.dispose();
  }

  updateParticles(dt: number): void {
    const pos = this.pPos, col = this.pCol;
    this.pool.step(dt, (d, i) => {
      const k = d.life / d.max;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      pos[i * 3] = d.x;
      pos[i * 3 + 1] = d.y;
      pos[i * 3 + 2] = 5;
      col[i * 3] = d.r * k;
      col[i * 3 + 1] = d.g * k;
      col[i * 3 + 2] = d.b * k;
    });
    this.pool.show(this.particles, 1, PARTICLE_REACH);
  }

  dropEffect(fx: Effect): void {
    this.root.remove(fx.obj);
    if (fx.dispose) fx.dispose(); else freeMaterial((fx.obj as GlowMesh).material);
  }

  updateEffects(dt: number): void {
    this.explosions.update(dt);
    this.abilityFx.update(dt);
    this.pulses.update(dt);
    this.effects = this.effects.filter((fx) => {
      fx.t += dt;
      const k = rampUp(fx.t, fx.duration);
      fx.update(k);
      if (k >= 1) { this.dropEffect(fx); return false; }
      return true;
    });
  }

  /** Remove everything that belongs to a match (call before starting a new one). */
  reset(): void {
    for (const view of this.views.values()) this.dropView(view);
    this.views.clear();
    for (const fx of this.effects) this.dropEffect(fx);
    this.effects = [];
    this.explosions.clear();
    this.abilityFx.clear();
    this.pulses.clear();
    this.pool.clear();
  }

  // ---------------------------------------------------------------- draw

  /**
   * Make what every drawn frame needs, the first time one is drawn: the
   * environment map (its shaders take over a second to compile on machines
   * without a GPU, such as CI) and the ship surface textures (started in the
   * workers). Waiting for a drawn frame lets the menu show first, and costs
   * nothing when nothing is drawn (the UI tests mostly check state).
   */
  prepare(): void {
    if (this.prepared) return;
    this.prepared = true;
    this.scene.environment ??= new THREE.PMREMGenerator(this.gl).fromScene(new RoomEnvironment(), 0.04).texture;
    prepareSurfaces();
  }

  /** Draw a frame. `frameDt` is how far the picture moves on: 0 while the game stands still. `realDt` is the time since the last frame, for what goes on regardless: clouds appearing as their textures arrive. */
  render(world: World | null | undefined, frameDt: number, realDt = frameDt): void {
    this.prepare();
    this.buildTheme();
    if (world) {
      this.handleEvents(world.drainEvents(), world);
      this.sync(world, frameDt);
    }
    this.updateParticles(frameDt);
    this.updateEffects(frameDt);
    if (this.fadeIns.length) this.skyStale = true;
    this.fadeIns = this.fadeIns.filter((f) => {
      f.t = Math.min(1, f.t + realDt / 0.6);
      f.material.opacity = f.opacity * f.t;
      return f.t < 1;
    });
    const spin = ((this.theme.centralBody.rotationSpeed ?? 6) * Math.PI / 180) * frameDt;
    this.centralBodyMesh.rotation.y += spin;
    if (this.cloudMesh) this.cloudMesh.rotation.y += spin * 1.35;
    if (this.slingRing) this.slingRing.rotation.z += frameDt * 0.15;
    this.bodyView?.update(this.time);
    this.time += frameDt;
    if (this.starMaterial) this.starMaterial.uniforms.time.value = this.time;

    this.updateCamera(world, frameDt);
    this.shake *= Math.pow(0.02, frameDt);
    const sx = (this.rng() - 0.5) * this.shake, sy = (this.rng() - 0.5) * this.shake;
    const height = this.view.h / 2 / Math.tan((this.fov * Math.PI) / 360);
    this.camera.position.set(this.view.x + sx, this.view.y + sy, height);
    this.camera.lookAt(this.view.x + sx, this.view.y + sy, 0);
    // Stars drift slowly with the camera for a hint of parallax.
    this.bgCamera.position.set(this.view.x * SKY_DRIFT, this.view.y * SKY_DRIFT, 1000);
    this.bgCamera.lookAt(this.view.x * SKY_DRIFT, this.view.y * SKY_DRIFT, 0);
    this.bakeSky();

    this.composer.render(frameDt);
  }

  /** The sky, then each copy of the arena (for wraparound) that reaches into view. Called by the composer's first pass. */
  drawScenes(): void {
    // New materials are built before they are drawn, and wait out of sight until they are ready
    // (src/shader-gate.ts). Built here, with the composer's buffer bound as it will be for the
    // draw: a shader made for another target (the screen) would be another shader.
    try {
      this.shaders.hold(this.bgScene, this.bgCamera);
      this.shaders.hold(this.scene, this.camera);
      this.gl.render(this.bgScene, this.bgCamera);
      // Work out where everything is once, not once per copy (see the constructor).
      this.scene.updateMatrixWorld();
      const at = this.cameraAt.copy(this.camera.position);
      const hh = this.view.h / 2 + Math.abs(this.shake), hw = hh * this.aspect;
      for (const ox of [-this.arena.width, 0, this.arena.width]) {
        if (Math.abs(ox - this.view.x) > this.arena.width / 2 + hw + WRAP_MARGIN) continue;
        for (const oy of [-this.arena.height, 0, this.arena.height]) {
          if (Math.abs(oy - this.view.y) > this.arena.height / 2 + hh + WRAP_MARGIN) continue;
          // Moving the camera the other way shows the same picture as moving the
          // world, and leaves everything in the world where it was.
          this.camera.position.set(at.x - ox, at.y - oy, at.z);
          this.gl.render(this.scene, this.camera);
        }
      }
      this.camera.position.copy(at);
    } finally {
      this.shaders.release();
    }
  }
}
