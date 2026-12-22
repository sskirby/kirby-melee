// The backdrop: clouds, galaxies and twinkling stars, far behind the arena. Each
// match rolls its own (src/theme.ts), and the renderer makes a new view when it changes.

import * as THREE from 'three';
import { FULL_TURN, angularRadius, fromDegrees, times, toDegrees } from '../angles.ts';
import { rampUp } from '../curves.ts';
import { freeTree } from '../dispose.ts';
import { GALAXY_TYPES, galaxyTexture, nebulaFullness, nebulaTexture } from '../textures.ts';
import type { Theme } from '../theme.ts';
import type { GameConfig } from '../types.ts';
import { makeRng } from '../util.ts';

/** The most stars, and galaxies of each kind, drawn whatever the config asks for: an online host's could freeze the page. */
const MAX_STARS = 50_000, MAX_GALAXIES = 100;

/** The camera layer for what is drawn only into the baked sky (see SkyView.bake). */
const BAKE_LAYER = 1;
/** How far in front of the background camera the baked sky hangs: about where the clouds were. */
const SKY_DISTANCE = 1750;
/** The baked sky's height in pixels. The clouds are soft (512 pixels each across more than the whole view), so this loses nothing. */
const SKY_PIXELS = 512;
/** How far the background camera drifts for each unit the arena's camera moves, for a hint of parallax. */
export const SKY_DRIFT = 0.08;

/** How long a cloud takes to fade in, in seconds. */
const CLOUD_FADE = 0.6;

export class SkyView {
  /** The top of the sky's meshes, to be drawn with a camera of its own, behind the arena. */
  obj = new THREE.Group();
  /** The clouds. They are only ever drawn into the picture. */
  nebulas: THREE.Mesh[] = [];
  /** Clouds fading in after their textures arrive, `t` seconds ago. */
  fadeIns: { material: THREE.MeshBasicMaterial; opacity: number; t: number }[] = [];
  /** What the clouds are blended into, and the one plane that shows it (see bake). */
  target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  picture = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    // Added to what is behind it as it stands: the clouds' own transparency is already in the picture's colours.
    map: this.target.texture, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }));
  /** Takes the picture. */
  camera = new THREE.PerspectiveCamera();
  /** The screen shape the picture was last taken for (0: not yet). */
  bakedAspect = 0;
  /** The picture has to be taken again: a cloud has arrived or changed brightness since, or the GPU lost it. */
  stale = false;
  starMaterial: THREE.ShaderMaterial;
  arena: GameConfig['arena'];
  disposed = false;

  /** `sprite`: the soft dot each star is drawn as (not the sky's to free). `pixelRatio`: see setPixelRatio. */
  constructor(game: GameConfig, bg: Theme['background'], sprite: THREE.Texture, pixelRatio: number) {
    this.arena = game.arena;
    this.picture.visible = false;
    this.obj.add(this.picture);
    const r: Partial<GameConfig['render']> = game.render ?? {};
    const rng = makeRng(bg.seed);

    // Nebulas: big soft planes, drawn into one picture of the sky (see bake).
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
        if (this.disposed) { map.dispose(); return; } // the sky changed meanwhile
        material.map = map;
        material.needsUpdate = true;
        m.visible = true;
        this.fadeIns.push({ material, opacity: pl.o * Math.min(1, 0.7 / full), t: 0 });
      }, (err) => console.error('Could not make a nebula texture', err));
      m.position.set(pl.x + (rng() - 0.5) * 400, pl.y + (rng() - 0.5) * 300, pl.z);
      m.rotation.z = rng() * FULL_TURN;
      this.obj.add(m);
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
      this.obj.add(m);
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
    this.starMaterial = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, map: { value: sprite }, pixelRatio: { value: pixelRatio } },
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
    this.obj.add(new THREE.Points(g, this.starMaterial));
  }

  /** How many pixels are drawn per CSS pixel each way: the stars are sized in pixels. */
  setPixelRatio(ratio: number): void {
    this.starMaterial.uniforms.pixelRatio.value = ratio;
  }

  /** Twinkle, and fade in the clouds that have arrived. `time`: seconds since the renderer started. `realDt` passes even while the game stands still. */
  update(time: number, realDt: number): void {
    this.starMaterial.uniforms.time.value = time;
    if (this.fadeIns.length) this.stale = true;
    this.fadeIns = this.fadeIns.filter((f) => {
      f.t += realDt;
      f.material.opacity = f.opacity * rampUp(f.t, CLOUD_FADE);
      return f.t < CLOUD_FADE;
    });
  }

  /**
   * Blend the sky's clouds into one picture. They are big soft sheets that
   * each cover most of the screen, so drawing them one over the other every
   * frame would fill the screen seven times before anything in the arena is
   * drawn; the picture fills it once. It is taken from the middle of the
   * arena, a little wider than the view so it still covers it wherever the
   * camera drifts, and taken again when a cloud arrives or fades in, when the
   * window changes shape, and after the GPU was reset. `camera` is the one that
   * draws `scene`, the backdrop this sky is in.
   */
  bake(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const { aspect } = camera, cam = this.camera;
    if (!this.nebulas.length || !Number.isFinite(aspect) || aspect <= 0) return;
    if (!this.stale && this.bakedAspect === aspect) return;
    // Half the view at the picture's distance, plus as far as the background camera can drift.
    const halfH = SKY_DISTANCE * Math.tan(fromDegrees(camera.fov) / 2);
    const h = halfH + (this.arena.height / 2) * SKY_DRIFT, w = halfH * aspect + (this.arena.width / 2) * SKY_DRIFT;
    cam.fov = toDegrees(times(angularRadius(h, SKY_DISTANCE), 2));
    cam.aspect = w / h;
    cam.near = camera.near;
    cam.far = camera.far;
    cam.position.set(0, 0, camera.position.z);
    cam.updateProjectionMatrix();
    cam.layers.set(BAKE_LAYER);
    this.target.setSize(Math.round((SKY_PIXELS * w) / h), SKY_PIXELS);

    const before = gl.getRenderTarget(), color = gl.getClearColor(new THREE.Color()), alpha = gl.getClearAlpha();
    gl.setRenderTarget(this.target);
    gl.setClearColor('#000000', 1);
    gl.clear();
    gl.render(scene, cam);
    // Back to where we were first: three.js fits the clear colour to whatever is being drawn into when it is set.
    gl.setRenderTarget(before);
    gl.setClearColor(color, alpha);

    this.picture.scale.set(2 * w, 2 * h, 1);
    this.picture.position.z = camera.position.z - SKY_DISTANCE;
    this.picture.visible = true;
    this.bakedAspect = aspect;
    this.stale = false;
  }

  dispose(): void {
    this.disposed = true;
    freeTree(this.obj, { pictures: true });
    this.target.dispose();
  }
}
