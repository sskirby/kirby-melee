// A ship: its hull model, plus the overlays every ship gets (player ring,
// crew and energy gauges, charge glow, fallback buff halo, held beam, klaw chain).

import * as THREE from 'three';
import type { ShipModel } from '../models.ts';
import { HeldBeam, KlawChain } from '../fx/beams.ts';
import { StartHighlight } from '../fx/start-highlight.ts';
import { BOOST_GLOW, BoostRing } from '../fx/power-up.ts';
import { WayOutArrow } from '../fx/way-out.ts';
import { onTheWayOut, wayOut, type LastWay } from '../way-out.ts';
import { HitFlash, HitGlow } from '../fx/hit-flash.ts';
import { clamp } from '../util.ts';
import { normAngle, toRadians } from '../angles.ts';
import { approach, clamp01, drain, flicker, wave } from '../curves.ts';
import { Emission } from '../emission.ts';
import { freeTree } from '../dispose.ts';
import type { Ship, World } from '../sim.ts';
import { hot, STATUS_COLORS, type EntityView, type GlowMesh, type ViewHost } from './view.ts';

/** A ship's model plus the overlays added to it here. */
type ShipParts = ShipModel & { ring?: GlowMesh; gauges?: Gauges; charge: GlowMesh; halo: GlowMesh };


/** How much roll a steady turn builds up, per radian a second of turning. */
const BANK_PER_TURN_RATE = 4 / 9;
/** How quickly the roll catches up with the turning and dies away after it. */
const BANK_RATE = 9.75;
/** How far the hull rolls into a turn, at most (radians). */
const MAX_BANK = 0.6;

/** How many puffs of exhaust a thrusting ship leaves, and sparks a shut-down one spits, per second. */
const EXHAUST_RATE = 30;
const SHUTDOWN_SPARK_RATE = 18;

/** How bright the player ring is, and how bright a cloaked ship's is (which flickers up by `CLOAKED_RING_FLICKER`). */
const RING_OPACITY = 0.55;
const CLOAKED_RING_OPACITY = 0.18;
const CLOAKED_RING_FLICKER = 0.08;
/** How far out the player ring sits, beyond 1.3 times the ship's radius, and how thick it is, in arena units (the same at any ship size). */
const RING_INSET = 4;
const RING_WIDTH = 2.5;

/** The crew and energy gauges: the same colours as the HUD bars' bright ends (HudBar in src/ui.tsx). */
const GAUGE_COLORS = { crew: '#5fd68a', energy: '#5fa8ff' };
/** The gauges' gap outside the player ring and their thickness (half the ring's), in arena units. */
const GAUGE_GAP = 3;
const GAUGE_WIDTH = RING_WIDTH / 2;
/** The ring that shows how long a power-up still works, outside the gauges: its gap and thickness. */
const BOOST_GAP = 4;
const BOOST_WIDTH = 4;
/** A built-in ram (src/sim/gear.ts): the bar round the front of the hull that shows what it covers, in the ship's own units (its radius is 1). */
const RAM_INNER = 1.12;
const RAM_OUTER = 1.24;
const RAM_COLOR = '#ffd27a';
const RAM_OPACITY = 0.8;
/** The gap left between the two gauges at the top and at the bottom of the circle, each side of the middle (radians). */
const GAUGE_END_GAP = 0.32;
/** How bright a gauge's filled part and its empty track are. */
const GAUGE_OPACITY = 0.9;
const GAUGE_TRACK_OPACITY = 0.05;
/** An ability refused for want of energy: the whole energy arc lights up in this colour and fades back over this long, in seconds. */
const REFUSED_COLOR = '#ff3b30';
const REFUSED_SECONDS = 0.5;

/**
 * Crew and energy as two arcs just outside the player ring: crew round the
 * left side, energy round the right, each filling from the bottom up. They
 * stay put on screen however the ship turns. One ring-shaped mesh draws both
 * (one draw call), its shader picking the side and how much of it is lit.
 */
class Gauges {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  u: Record<'crew' | 'energy' | 'opacity' | 'refused', THREE.IUniform<number>>;

  /** `inner` and `width` are in the ship's own units (its radius is 1). */
  constructor(inner: number, width: number) {
    this.u = { crew: { value: 1 }, energy: { value: 1 }, opacity: { value: 1 }, refused: { value: 0 } };
    this.mesh = new THREE.Mesh(new THREE.RingGeometry(inner, inner + width, 64), new THREE.ShaderMaterial({
      uniforms: {
        ...this.u,
        crewColor: { value: new THREE.Color(GAUGE_COLORS.crew) }, energyColor: { value: new THREE.Color(GAUGE_COLORS.energy) },
        refusedColor: { value: new THREE.Color(REFUSED_COLOR) },
        endGap: { value: GAUGE_END_GAP }, fillOpacity: { value: GAUGE_OPACITY }, trackOpacity: { value: GAUGE_TRACK_OPACITY },
      },
      vertexShader: GAUGE_VERTEX, fragmentShader: GAUGE_FRAGMENT,
      transparent: true, depthWrite: false,
    }));
    this.mesh.position.z = -0.5;
  }

  /** An ability was pressed that the ship hasn't the energy for: blink the energy arc. */
  refuse(): void { this.u.refused.value = 1; }

  /** Show this much crew and energy (0 to 1 each), this bright, on a ship turned `angle` radians, `dt` seconds after the last time. */
  update(crew: number, energy: number, opacity: number, angle: number, dt: number): void {
    this.u.refused.value = drain(this.u.refused.value, dt / REFUSED_SECONDS);
    this.mesh.rotation.z = -angle; // undo the ship's turn, so crew stays on the left of the screen
    this.u.crew.value = clamp01(crew);
    this.u.energy.value = clamp01(energy);
    this.u.opacity.value = opacity;
  }
}

const GAUGE_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * Each half of the ring (crew on the left, energy on the right) runs from just
 * off the bottom to just off the top, leaving `endGap` radians clear each side
 * of both. It is lit up to its share and a faint track after that. `refused`
 * (1 fading to 0) lights the whole energy side in its own colour.
 */
const GAUGE_FRAGMENT = /* glsl */ `
uniform vec3 crewColor, energyColor, refusedColor;
uniform float crew, energy, refused, opacity, endGap, fillOpacity, trackOpacity;
varying vec2 vAt;
const float HALF_PI = 1.5707963;
void main() {
  bool left = vAt.x < 0.0;
  // Angle up from the bottom of the ring, round this side: 0 at the bottom, pi at the top.
  float up = atan(vAt.y, abs(vAt.x)) + HALF_PI;
  float along = (up - endGap) / (2.0 * HALF_PI - 2.0 * endGap);
  if (along < 0.0 || along > 1.0) discard;
  float full = left ? crew : energy;
  bool lit = along <= full && full > 0.0;
  gl_FragColor = lit ? vec4(left ? crewColor : energyColor, fillOpacity * opacity) : vec4(vec3(1.0), trackOpacity * opacity);
  if (!left) gl_FragColor = mix(gl_FragColor, vec4(refusedColor, fillOpacity * opacity), refused);
}`;

export class ShipView implements EntityView<Ship> {
  host: ViewHost;
  obj: THREE.Object3D;
  model: ShipParts;
  /** A held beam (tractor, web, projector) and the klaw's chain: src/fx/beams.ts. */
  held: HeldBeam;
  chain: KlawChain;
  hitFlash: HitFlash;
  boost: BoostRing;
  ram?: GlowMesh;
  exhaustPuffs = new Emission();
  sparks = new Emission();
  /** The player ring closing in from wide at the start of a duel, so players can find their ships. */
  highlight?: StartHighlight;
  /** Shows a player stuck in the central body's well how to burn out of it, and which way round it last pointed. */
  arrow?: WayOutArrow;
  lastWay: LastWay = { shown: false };
  /** How far out from the ship's centre its hull, player ring and gauges reach, in arena units. */
  reach: number;
  /** How hard the ship has been turning lately, which the hull rolls with. */
  bank = 0;
  lastAngle?: number;

  constructor(host: ViewHost, e: Ship) {
    this.host = host;
    const model = host.shipYard.take(e.cfg) as ShipParts;
    const r = host.game.render;
    if (r.showPlayerRings) {
      // A faint ring in the player's color, so mirror matches stay readable.
      const color = r.playerColors[e.player] ?? '#ffffff';
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.3 + RING_INSET / e.r, 1.3 + (RING_INSET + RING_WIDTH) / e.r, 48),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: RING_OPACITY, depthWrite: false }),
      );
      ring.position.z = -0.5;
      model.root.add(ring);
      model.ring = ring;
      const seconds = r.startHighlightSeconds;
      if (seconds > 0) {
        // The model is scaled up to the ship's size: the ring above is this many of those units out to its middle, and this thick.
        const size = model.root.scale.x;
        this.highlight = new StartHighlight(color, seconds, size * (1.3 + (RING_INSET + RING_WIDTH / 2) / e.r), size * RING_WIDTH / e.r, size);
        model.root.add(this.highlight.mesh);
      }
    }
    if (r.showShipGauges) {
      const ringOuter = 1.3 + (RING_INSET + RING_WIDTH) / e.r;
      model.gauges = new Gauges(ringOuter + GAUGE_GAP / e.r, GAUGE_WIDTH / e.r);
      model.root.add(model.gauges.mesh);
    }
    // The model is scaled up to the ship's size; the hull stays inside the ring.
    this.reach = model.root.scale.x * (1.3 + (RING_INSET + RING_WIDTH + GAUGE_GAP + GAUGE_WIDTH) / e.r);
    this.boost = new BoostRing(this.reach / model.root.scale.x + BOOST_GAP / e.r, BOOST_WIDTH / e.r);
    model.root.add(this.boost.mesh);
    const { ram } = e.cfg.gear ?? {};
    if (ram) {
      const arc = toRadians(ram.arc);
      this.ram = new THREE.Mesh(new THREE.RingGeometry(RAM_INNER, RAM_OUTER, 32, 1, -arc / 2, arc), new THREE.MeshBasicMaterial({ color: RAM_COLOR, transparent: true, opacity: RAM_OPACITY, depthWrite: false }));
      model.root.add(this.ram);
    }
    if (r.showWayOut && host.ownSeats.has(e.player)) {
      this.arrow = new WayOutArrow(this.reach, model.root.scale.x);
      model.root.add(this.arrow.mesh);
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
    this.hitFlash = new HitFlash(model);
    this.held = new HeldBeam(host.fxHost);
    this.chain = new KlawChain(host.fxHost);
  }

  /** The ship lost `damage` crew to a hit, by a beam or something else. */
  hit(damage: number, byBeam: boolean): void { this.hitFlash.hit(damage, byBeam); }

  /** An ability was pressed that the ship hasn't the energy for. */
  refuse(): void { this.model.gauges?.refuse(); }

  cut(): void {
    this.bank = 0;
    this.lastAngle = undefined;
    this.lastWay = { shown: false };
    this.arrow?.hide();
    this.hitFlash.glow = new HitGlow();
  }

  update(e: Ship, world: World, frameDt: number): void {
    const m = this.model;
    this.obj.visible = e.alive;
    this.obj.rotation.set(0, 0, e.angle);
    this.bankIntoTurn(e, frameDt);
    for (const flame of m.flames) flame.scale.set(1, e.thrusting ? 0.7 + 0.5 * flicker(world.time, e.id) : 0.12, 1);
    m.update(world.time, e);

    const cloaked = e.cloak > 0 && !this.host.revealCloaked.has(e.id);
    // A holo-field makes the ship shimmer in and out of view.
    const phasing = (e.buff?.ab.evadeChance ?? 0) > 0 && wave(world.time, 53, e.id) > 0.55;
    m.body.visible = !cloaked && !phasing;
    const ringOpacity = cloaked ? CLOAKED_RING_OPACITY + CLOAKED_RING_FLICKER * wave(world.time, 12) : RING_OPACITY;
    if (m.ring) m.ring.material.opacity = ringOpacity;
    // A cloaked ship's gauges fade to no brighter than its ring, and so does a power-up's ring.
    m.gauges?.update(e.crew / e.cfg.crew, e.energy / e.cfg.energy.max, cloaked ? ringOpacity / GAUGE_OPACITY : 1, e.angle, frameDt);
    this.boost.update(e.boost && e.boost.t / e.boost.duration, e.boost?.what.color ?? '#ffffff', cloaked ? ringOpacity / BOOST_GLOW : 1, e.angle);
    if (this.ram) this.ram.material.opacity = cloaked ? ringOpacity : RAM_OPACITY;
    this.highlight?.update(world.time, !cloaked);
    this.showCharge(e, world.time);
    this.showWayOut(e, world, cloaked, frameDt);

    // Buffs, spool-ups, shields, cloaks and status effects have their own looks
    // (src/fx/auras.ts); only a buff those don't cover gets a pulsing halo.
    const drawn = this.host.abilityFx.ship(m, e, world, frameDt, e.cloak > 0 && !cloaked);
    this.hitFlash.update(frameDt, Math.max(0, ...world.ships.map((s) => (s === e ? 0 : s.channel?.damagePerSecond ?? 0))));
    const halo = e.buff && !drawn ? e.buff.ab : null;
    this.shutdownSparks(e, frameDt);
    m.halo.visible = !!halo;
    if (halo) {
      m.halo.material.color.set(halo.color ?? '#ffffff');
      m.halo.scale.setScalar(1.04 + 0.04 * wave(world.time, 10));
    }
    this.held.update(e, world.time, frameDt);
    this.chain.update(e, world.time);
    if (e.thrusting && !cloaked) this.exhaust(e, frameDt);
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

  /** The arrow out of the central body's well. A cloaked ship has none, since it would give the ship away, nor one nobody steers. */
  showWayOut(e: Ship, world: World, cloaked: boolean, frameDt: number): void {
    if (!this.arrow) return;
    const never = cloaked || !this.host.steered.has(e.player);
    const way = never ? null : wayOut(world, e, this.lastWay);
    this.lastWay = { side: way?.side ?? this.lastWay.side, shown: !!way };
    if (never) this.arrow.hide(); // (a stopped match's time stands still, so it couldn't fade)
    this.arrow.update(way?.heading ?? null, !!way && onTheWayOut(e, way), e.angle, world.time, frameDt);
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
  shutdownSparks(e: Ship, dt: number): void {
    if ((e.status?.shutdown ?? 0) <= 0) return;
    const { rng } = this.host;
    for (let n = this.sparks.due(SHUTDOWN_SPARK_RATE, dt); n > 0; n--) this.host.spawnParticles(e.x + (rng() - 0.5) * e.r, e.y + (rng() - 0.5) * e.r, 1, STATUS_COLORS.shutdown, 120, 0.2);
  }

  /** Puffs of exhaust from the tail, thrown backwards. */
  exhaust(e: Ship, dt: number): void {
    const puffs = this.exhaustPuffs.due(EXHAUST_RATE, dt);
    if (!puffs) return;
    const noseX = Math.cos(e.angle), noseY = Math.sin(e.angle);
    const tailX = e.x - noseX * e.r * 1.1, tailY = e.y - noseY * e.r * 1.1;
    this.host.spawnParticles(tailX, tailY, puffs, e.cfg.model.engine, 30, 0.35, -noseX * 80 + e.vx, -noseY * 80 + e.vy);
  }

  dispose(): void {
    freeTree(this.obj);
    this.held.dispose();
    this.chain.dispose();
  }
}
