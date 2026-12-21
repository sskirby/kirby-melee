// A ship: its hull model, plus the overlays every ship gets (player ring,
// charge glow, fallback buff halo, held beam, klaw chain).

import * as THREE from 'three';
import { buildShipModel, type ShipModel } from '../models.ts';
import { HeldBeam, KlawChain } from '../fx/beams.ts';
import { StartHighlight } from '../fx/start-highlight.ts';
import { clamp } from '../util.ts';
import { normAngle } from '../angles.ts';
import { approach, wave } from '../curves.ts';
import { freeTree } from '../dispose.ts';
import type { Ship, World } from '../sim.ts';
import type { GameConfig } from '../types.ts';
import { hot, STATUS_COLORS, type EntityView, type GlowMesh, type ViewHost } from './view.ts';

/** A ship's model plus the overlays added to it here. */
type ShipParts = ShipModel & { ring?: GlowMesh; charge: GlowMesh; halo: GlowMesh };

/** How long the start-of-duel ring takes to close onto each ship, unless `render.startHighlightSeconds` says otherwise. */
const START_HIGHLIGHT_SECONDS = 1.6;

/** How much roll a steady turn builds up, per radian a second of turning. */
const BANK_PER_TURN_RATE = 4 / 9;
/** How quickly the roll catches up with the turning and dies away after it. */
const BANK_RATE = 9.75;
/** How far the hull rolls into a turn, at most (radians). */
const MAX_BANK = 0.6;

export class ShipView implements EntityView<Ship> {
  host: ViewHost;
  obj: THREE.Object3D;
  model: ShipParts;
  /** A held beam (tractor, web, projector) and the klaw's chain: src/fx/beams.ts. */
  held: HeldBeam;
  chain: KlawChain;
  /** The player ring closing in from wide at the start of a duel, so players can find their ships. */
  highlight?: StartHighlight;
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
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      ring.position.z = -0.5;
      model.root.add(ring);
      model.ring = ring;
      const seconds = r.startHighlightSeconds ?? START_HIGHLIGHT_SECONDS;
      if (seconds > 0) {
        // The model is scaled up to the ship's size: the ring above is 1.3 + 5.25 / e.r of those units out, 2.5 / e.r thick.
        const size = model.root.scale.x;
        this.highlight = new StartHighlight(color, seconds, size * (1.3 + 5.25 / e.r), size * 2.5 / e.r, size);
        model.root.add(this.highlight.mesh);
      }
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
    if (m.ring) m.ring.material.opacity = cloaked ? 0.18 + 0.08 * wave(world.time, 12) : 0.55;
    this.highlight?.update(world.time, !cloaked);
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
