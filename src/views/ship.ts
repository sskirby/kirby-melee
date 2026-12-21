// A ship: its hull model, plus the overlays every ship gets (player ring,
// crew and energy gauges, charge glow, fallback buff halo, held beam, klaw chain).

import * as THREE from 'three';
import { buildShipModel, type ShipModel } from '../models.ts';
import { HeldBeam, KlawChain } from '../fx/beams.ts';
import { clamp } from '../util.ts';
import { normAngle } from '../angles.ts';
import { approach, clamp01, wave } from '../curves.ts';
import { freeTree } from '../dispose.ts';
import type { Ship, World } from '../sim.ts';
import type { GameConfig } from '../types.ts';
import { hot, STATUS_COLORS, type EntityView, type GlowMesh, type ViewHost } from './view.ts';

/** A ship's model plus the overlays added to it here. */
type ShipParts = ShipModel & { ring?: GlowMesh; gauges?: Gauges; charge: GlowMesh; halo: GlowMesh };

/** How much roll a steady turn builds up, per radian a second of turning. */
const BANK_PER_TURN_RATE = 4 / 9;
/** How quickly the roll catches up with the turning and dies away after it. */
const BANK_RATE = 9.75;
/** How far the hull rolls into a turn, at most (radians). */
const MAX_BANK = 0.6;

/** How bright the player ring is, and how bright a cloaked ship's is (which flickers up by `CLOAKED_RING_FLICKER`). */
const RING_OPACITY = 0.55;
const CLOAKED_RING_OPACITY = 0.18;
const CLOAKED_RING_FLICKER = 0.08;

/** The crew and energy gauges: the same colours as the HUD bars' bright ends (HudBar in src/ui.tsx). */
const GAUGE_COLORS = { crew: '#5fd68a', energy: '#5fa8ff' };
/** The gauges' gap outside the player ring and their thickness, in arena units (the same at any ship size). */
const GAUGE_GAP = 3;
const GAUGE_WIDTH = 3.5;
/** The gap left between the two gauges at the top and at the bottom of the circle, each side of the middle (radians). */
const GAUGE_END_GAP = 0.32;
/** How bright a gauge's filled part and its empty track are. */
const GAUGE_OPACITY = 0.9;
const GAUGE_TRACK_OPACITY = 0.05;

/**
 * Crew and energy as two arcs just outside the player ring: crew round the
 * left side, energy round the right, each filling from the bottom up. They
 * stay put on screen however the ship turns.
 */
class Gauges {
  group = new THREE.Group();
  crew: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  energy: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;

  /** `inner` and `width` are in the ship's own units (its radius is 1). */
  constructor(inner: number, width: number) {
    // The right half of a circle, from just right of the bottom round to just right of the top.
    const span = Math.PI - 2 * GAUGE_END_GAP;
    const shape = new THREE.RingGeometry(inner, inner + width, 32, 1, -Math.PI / 2 + GAUGE_END_GAP, span);
    const gauge = (color: string) => new THREE.Mesh(shape, new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(color) }, full: { value: 1 }, opacity: { value: 1 },
        start: { value: -Math.PI / 2 + GAUGE_END_GAP }, span: { value: span },
        fillOpacity: { value: GAUGE_OPACITY }, trackOpacity: { value: GAUGE_TRACK_OPACITY },
      },
      vertexShader: GAUGE_VERTEX, fragmentShader: GAUGE_FRAGMENT,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.energy = gauge(GAUGE_COLORS.energy);
    // Crew is the same arc mirrored onto the left side.
    this.crew = gauge(GAUGE_COLORS.crew);
    this.crew.scale.x = -1;
    this.group.add(this.crew, this.energy);
    this.group.position.z = -0.5;
  }

  /** Show this much crew and energy (0 to 1 each), this bright, on a ship turned `angle` radians. */
  update(crew: number, energy: number, opacity: number, angle: number): void {
    this.group.rotation.z = -angle; // undo the ship's turn, so crew stays on the left of the screen
    this.crew.material.uniforms.full.value = clamp01(crew);
    this.energy.material.uniforms.full.value = clamp01(energy);
    this.crew.material.uniforms.opacity.value = this.energy.material.uniforms.opacity.value = opacity;
  }
}

const GAUGE_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Lit along the arc up to `full` of its length, a faint track after that. */
const GAUGE_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float full, opacity, start, span, fillOpacity, trackOpacity;
varying vec2 vAt;
void main() {
  float along = (atan(vAt.y, vAt.x) - start) / span;
  bool lit = along <= full && full > 0.0;
  gl_FragColor = lit ? vec4(color, fillOpacity * opacity) : vec4(vec3(1.0), trackOpacity * opacity);
}`;

export class ShipView implements EntityView<Ship> {
  host: ViewHost;
  obj: THREE.Object3D;
  model: ShipParts;
  /** A held beam (tractor, web, projector) and the klaw's chain: src/fx/beams.ts. */
  held: HeldBeam;
  chain: KlawChain;
  /** How hard the ship has been turning lately, which the hull rolls with. */
  bank = 0;
  lastAngle?: number;

  constructor(host: ViewHost, e: Ship) {
    this.host = host;
    const model = buildShipModel(e.cfg) as ShipParts;
    const r: Partial<GameConfig['render']> = host.game.render ?? {};
    if (r.showPlayerRings !== false) {
      // A faint ring in the player's color, so mirror matches stay readable.
      const color = r.playerColors?.[e.player] ?? '#ffffff';
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.3 + 4 / e.r, 1.3 + 6.5 / e.r, 48), // constant ~2.5 units thick
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: RING_OPACITY, depthWrite: false }),
      );
      ring.position.z = -0.5;
      model.root.add(ring);
      model.ring = ring;
    }
    if (r.showShipGauges !== false) {
      const ringOuter = 1.3 + 6.5 / e.r;
      model.gauges = new Gauges(ringOuter + GAUGE_GAP / e.r, GAUGE_WIDTH / e.r);
      model.root.add(model.gauges.group);
    }
    model.charge = new THREE.Mesh(host.geo.flash, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    model.charge.position.set(1.1, 0, 0.3);
    model.charge.visible = false;
    model.root.add(model.charge);
    model.halo = new THREE.Mesh(new THREE.RingGeometry(1.7, 1.95, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    model.halo.visible = false;
    model.root.add(model.halo);
    host.root.add(model.root);
    this.model = model;
    this.obj = model.root;
    this.held = new HeldBeam(host.fxHost);
    this.chain = new KlawChain(host.fxHost);
  }

  update(e: Ship, world: World, frameDt: number): void {
    const m = this.model;
    this.obj.visible = e.alive;
    this.obj.rotation.set(0, 0, e.angle);
    this.bankIntoTurn(e, frameDt);
    for (const flame of m.flames) flame.scale.set(1, e.thrusting ? 0.7 + this.host.rng() * 0.5 : 0.12, 1);
    m.update(world.time, e);

    const cloaked = e.cloak > 0;
    // A holo-field makes the ship shimmer in and out of view.
    const phasing = (e.buff?.ab.evadeChance ?? 0) > 0 && wave(world.time, 53, e.id) > 0.55;
    m.body.visible = !cloaked && !phasing;
    const ringOpacity = cloaked ? CLOAKED_RING_OPACITY + CLOAKED_RING_FLICKER * wave(world.time, 12) : RING_OPACITY;
    if (m.ring) m.ring.material.opacity = ringOpacity;
    // A cloaked ship's gauges fade with its ring.
    m.gauges?.update(e.crew / e.cfg.crew, e.energy / e.cfg.energy.max, ringOpacity / RING_OPACITY, e.angle);
    this.showCharge(e, world.time);

    // Buffs, spool-ups, shields, cloaks and status effects have their own looks
    // (src/fx/auras.ts); only a buff those don't cover gets a pulsing halo.
    const drawn = this.host.abilityFx.ship(m, e, world, frameDt);
    const halo = e.buff && !drawn ? e.buff.ab : null;
    this.shutdownSparks(e);
    m.halo.visible = !!halo;
    if (halo) {
      m.halo.material.color.set(halo.color ?? '#ffffff');
      m.halo.scale.setScalar(1.04 + 0.04 * wave(world.time, 10));
    }
    this.held.update(e, world.time);
    this.chain.update(e, world.time);
    if (e.thrusting && !cloaked) this.exhaust(e);
  }

  /**
   * Roll the hull into turns a little, for a bit of 3D life. The roll follows
   * how fast the ship is turning (radians a second), by the time that has
   * passed and not by the frame, so it looks the same on any display.
   */
  bankIntoTurn(e: Ship, frameDt: number): void {
    const turned = normAngle((this.lastAngle ?? e.angle) - e.angle);
    this.lastAngle = e.angle;
    if (frameDt > 0) this.bank = approach(this.bank, (turned / frameDt) * BANK_PER_TURN_RATE, BANK_RATE, frameDt);
    this.model.root.children[0].rotation.x = clamp(this.bank * 4, -MAX_BANK, MAX_BANK);
  }

  /** A charging beam or a held charge shot: a glow at the nose that grows until it fires. */
  showCharge(e: Ship, time: number): void {
    const glow = this.model.charge;
    glow.visible = !!(e.charging || e.holdCharge);
    if (e.charging) {
      const charged = 1 - e.charging.t / e.charging.ab.chargeTime;
      glow.material.color.copy(hot(e.charging.ab.color, 3));
      glow.scale.setScalar(0.15 + charged * 0.45);
    } else if (e.holdCharge) {
      const charged = e.holdCharge.t / e.holdCharge.ab.holdCharge!.maxTime;
      glow.material.color.copy(hot(e.holdCharge.ab.color, 3));
      // Fully charged, it throbs.
      glow.scale.setScalar((0.15 + charged * 0.4) * (charged >= 1 ? 1 + 0.12 * wave(time, 40) : 1));
    }
  }

  /** A shut-down ship spits the odd spark from somewhere on its hull. */
  shutdownSparks(e: Ship): void {
    const { rng } = this.host;
    if ((e.status?.shutdown ?? 0) > 0 && rng() < 0.3) this.host.spawnParticles(e.x + (rng() - 0.5) * e.r, e.y + (rng() - 0.5) * e.r, 1, STATUS_COLORS.shutdown, 120, 0.2);
  }

  /** Every other frame or so, a puff of exhaust from the tail, thrown backwards. */
  exhaust(e: Ship): void {
    if (this.host.rng() >= 0.5) return;
    const noseX = Math.cos(e.angle), noseY = Math.sin(e.angle);
    const tailX = e.x - noseX * e.r * 1.1, tailY = e.y - noseY * e.r * 1.1;
    this.host.spawnParticles(tailX, tailY, 1, e.cfg.model.engine, 30, 0.35, -noseX * 80 + e.vx, -noseY * 80 + e.vy);
  }

  dispose(): void {
    freeTree(this.obj);
    this.held.dispose();
    this.chain.dispose();
  }
}
