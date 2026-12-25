// Paints the campaign's map: the galaxy under a grid of hexes, dark cloud over what is unexplored, and every place the
// player knows of with its name and the fact that matters written on it. It draws on a canvas of its own with the plain
// 2D context, and only when something changed. What the pictures show: src/portraits.ts and src/skygen.ts.
// src/campaign-ui.tsx puts it on the page.

import { makeRng, clamp } from './util.ts';
import { approach } from './curves.ts';
import { FULL_TURN, QUARTER_TURN, angleOf, turned, type Radians } from './angles.ts';
import { hexCentre, hexesOf, sameHex, type Hex } from './hex.ts';
import { factOf, guardsOf } from './campaign-words.ts';
import { EMPTY_SPACE, NEBULA_KINDS, SKY_H, SKY_W, type SkySpec } from './skygen.ts';
import { runBands } from './texture-jobs.ts';
import { skyPalettes } from './views/sky.ts';
import type { Campaign, Place } from './campaign.ts';
import type { Portraits } from './portraits.ts';
import type { Color, GameConfig, ShipConfig } from './types.ts';

/** What the map shows. */
export interface MapView {
  campaign: Campaign;
  /** The hex the player is looking at. */
  cursor: Hex;
  game: GameConfig;
  ships: readonly ShipConfig[];
  portraits: Portraits;
}

/** The least size of a hex, in CSS pixels from its middle to a corner: a finger has to hit it, and its words to fit. A map that needs more room than there is can be scrolled. */
const LEAST_HEX = 23;
/** Around the map, in hexes. */
const MARGIN = 0.35;
/** How fast fog goes and the ark flies, as the rate of `approach`. */
const RATE = 5;
/** How many rows of pixels the sky is painted in: it is small, and dimmed. */
const SKY_ROWS = 540;
/** How dark the galaxy is behind the hexes, and how dark the unexplored part. */
const DIMMED = 'rgba(4,7,15,0.25)', CLOUD = 'rgba(3,5,12,0.9)';
const OURS = '#5fd68a', DANGER = '#ff9a80', GOODS = '#ffd27a', REACH = '#7fbeff', INK = '#dfe6f3';
const TONES = { ours: OURS, danger: DANGER, goods: GOODS } as const;

export interface MapSize {
  hex: number;
  width: number;
  height: number;
  /** Where the hexes start: they are in the middle of a room with some to spare. */
  left: number;
  top: number;
}

/** How big the map is drawn in this much room: all of it, or more, which can be scrolled. */
export function mapSize({ width: across, height: down }: { width: number; height: number }, room: { width: number; height: number }): MapSize {
  const wide = Math.sqrt(3) * (across + 0.5) + 2 * MARGIN, high = 1.5 * down + 0.5 + 2 * MARGIN;
  const hex = Math.max(LEAST_HEX, Math.min(room.width / wide, room.height / high));
  const width = Math.max(room.width, Math.floor(hex * wide)), height = Math.max(room.height, Math.floor(hex * high));
  return { hex, width, height, left: (width - hex * wide) / 2, top: (height - hex * high) / 2 };
}

/** Where a hex's middle is on the map, in CSS pixels. */
export const placeOf = (h: Hex, size: MapSize): { x: number; y: number } => spotOf(hexCentre(h), size);

/** The same for a spot between hexes. */
const spotOf = ({ x, y }: { x: number; y: number }, { hex, left, top }: MapSize) => ({ x: left + (x + Math.sqrt(3) / 2 + MARGIN) * hex, y: top + (y + 1 + MARGIN) * hex });

/** The hex at a spot on the map, or null outside it. */
export function hexAt(map: { width: number; height: number }, size: MapSize, x: number, y: number): Hex | null {
  let best: Hex | null = null, least = size.hex;
  for (const h of hexesOf(map)) {
    const at = placeOf(h, size), d = Math.hypot(at.x - x, at.y - y);
    if (d < least) { least = d; best = h; }
  }
  return best;
}

/** Which way a ship points that goes from one spot to another, clockwise from up the page. Null if it goes nowhere. */
export function headingTo(from: { x: number; y: number }, to: { x: number; y: number }): Radians | null {
  const x = to.x - from.x, y = to.y - from.y;
  return x || y ? turned(angleOf(x, y), QUARTER_TURN) : null;
}

export class MapPainter {
  private readonly canvas: HTMLCanvasElement;
  private size: MapSize = { hex: LEAST_HEX, width: 1, height: 1, left: 0, top: 0 };
  private view: MapView | null = null;
  /** How far each hex is uncovered on screen, 0 to 1, and where the ark is on its way: in units of hexes. */
  private uncovered: number[] = [];
  private ark: { x: number; y: number; turn: Radians } = { x: 0, y: 0, turn: QUARTER_TURN };
  /** Where it is going, or is. */
  private goal = { x: 0, y: 0 };
  private sky: HTMLCanvasElement | null = null;
  private skySeed: number | null = null;
  private frame = 0;
  private last = 0;
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(canvas: HTMLCanvasElement) { this.canvas = canvas; }

  /** Fit the map into this much room. Returns its size. */
  fit(room: { width: number; height: number }, map: { width: number; height: number }): MapSize {
    this.size = mapSize(map, room);
    const ratio = Math.min(window.devicePixelRatio || 1, 2), { width, height } = this.size;
    Object.assign(this.canvas, { width: width * ratio, height: height * ratio });
    Object.assign(this.canvas.style, { width: `${width}px`, height: `${height}px` });
    if (this.view) this.paint();
    return this.size;
  }

  /** Show this from now on. The fog and the ark take a moment to follow. */
  show(view: MapView): void {
    const first = this.view?.campaign !== view.campaign;
    this.view = view;
    const goal = hexCentre(view.campaign.state.ark);
    this.ark.turn = first ? QUARTER_TURN : headingTo(this.goal, goal) ?? this.ark.turn;
    if (first) this.settle();
    this.goal = goal;
    this.paintSky(view);
    this.animate();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.view = null;
  }

  private goals(): { seen: number[]; ark: { x: number; y: number } } {
    const { campaign: { rules, state } } = this.view!, seen = new Set(state.seen);
    return { seen: hexesOf(rules.map).map((_, i) => Number(seen.has(i))), ark: hexCentre(state.ark) };
  }

  private settle(): void {
    const { seen, ark } = this.goals();
    this.uncovered = seen;
    Object.assign(this.ark, ark);
  }

  private animate(): void {
    cancelAnimationFrame(this.frame);
    this.last = performance.now();
    const step = (now: number) => {
      if (!this.view) return;
      const dt = Math.min(0.1, (now - this.last) / 1000), { seen, ark } = this.goals();
      this.last = now;
      if (this.still.matches) this.settle();
      this.uncovered = seen.map((to, i) => follow(this.uncovered[i] ?? 0, to, dt));
      const { x, y } = this.ark;
      Object.assign(this.ark, { x: follow(x, ark.x, dt), y: follow(y, ark.y, dt) });
      this.paint();
      if (this.ark.x !== ark.x || this.ark.y !== ark.y || seen.some((to, i) => this.uncovered[i] !== to)) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** Have the galaxy painted that goes with this campaign, once. */
  private paintSky({ campaign: { state: { seed } }, game }: MapView): void {
    if (this.skySeed === seed) return;
    this.skySeed = seed;
    this.sky = null;
    const rng = makeRng(seed), palettes = skyPalettes(game.render.nebulaPalettes, null, rng).slice(0, 3);
    if (!palettes.length) return; // (a mod may want no nebulas)
    const sky: SkySpec = { kind: NEBULA_KINDS[Math.floor(rng() * NEBULA_KINDS.length)], palettes, seed: Math.floor(rng() * 1e6) };
    runBands(SKY_ROWS, (y0, y1) => ({ kind: 'sky', sky, y0, y1, height: SKY_ROWS })).then((bands) => {
      if (this.skySeed !== seed) return;
      this.sky = skyPicture(bands);
      if (this.view) this.paint();
    }, (err) => console.error('Could not paint the campaign\'s sky', err));
  }

  // -------------------------------------------------------------- painting

  private paint(): void {
    const g = this.canvas.getContext('2d'), { view, size: { hex: s, width, height } } = this;
    if (!g || !view) return;
    const { campaign: c, cursor } = view, { state } = c, hexes = hexesOf(c.rules.map), at = (h: Hex) => placeOf(h, this.size);
    const ratio = this.canvas.width / width;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = EMPTY_SPACE;
    g.fillRect(0, 0, width, height);
    if (this.sky) {
      const k = Math.max(width / this.sky.width, height / this.sky.height), w = this.sky.width * k, h = this.sky.height * k;
      g.drawImage(this.sky, (width - w) / 2, (height - h) / 2, w, h);
    }
    g.fillStyle = DIMMED;
    g.fillRect(0, 0, width, height);
    this.paintCloud(g, hexes);

    hexes.forEach((h, i) => {
      const reach = c.canMove(h), boss = sameHex(h, state.flagship), { x, y } = at(h);
      outline(g, x, y, s * 0.97);
      if (reach || boss) { g.fillStyle = boss ? 'rgba(255,90,70,0.2)' : 'rgba(95,168,255,0.12)'; g.fill(); }
      g.strokeStyle = reach ? REACH : `rgba(190,210,255,${0.09 + 0.22 * this.uncovered[i]})`;
      g.lineWidth = reach ? 1.6 : 1;
      g.stroke();
    });
    const chosen = at(cursor);
    outline(g, chosen.x, chosen.y, s * 0.9);
    g.strokeStyle = GOODS;
    g.lineWidth = 2.5;
    g.stroke();

    state.places.forEach((place, i) => {
      const { x, y } = at(place);
      if (c.isSeen(place)) this.paintPlace(g, place, i, x, y);
      else if (c.isNoticed(place)) write(g, '?', x, y + s * 0.28, s * 0.85, GOODS, true);
    });
    const home = at(state.flagship);
    picture(g, view.portraits.ship(c.flagship), home.x, home.y, s * 1.6, -QUARTER_TURN);
    write(g, 'Flagship', home.x, home.y + s * 0.82, s * 0.32, DANGER, true);

    // (In the corner of a place it is at, which stays in sight.)
    const ark = spotOf(this.ark, this.size), own = c.rules.ark.ship, look = view.ships.find((q) => q.id === own);
    glow(g, ark.x, ark.y, s * 1.1, 'rgba(95,168,255,0.45)');
    if (look) picture(g, view.portraits.ship(look), ark.x, ark.y, s * 1.5, this.ark.turn);
    if (!c.placeAt(state.ark)) write(g, 'Ark', ark.x, ark.y + s * 0.88, s * 0.34, '#bfe0ff', true);
  }

  /** Dark cloud with soft edges over what is unexplored. */
  private paintCloud(g: CanvasRenderingContext2D, hexes: Hex[]): void {
    const { hex: s, width, height } = this.size, cloud = document.createElement('canvas');
    cloud.width = width / 2; // (soft anyway)
    cloud.height = height / 2;
    const q = cloud.getContext('2d');
    if (!q) return;
    q.scale(0.5, 0.5);
    q.fillStyle = CLOUD;
    q.fillRect(0, 0, width, height);
    q.globalCompositeOperation = 'destination-out';
    hexes.forEach((h, i) => {
      const seen = this.uncovered[i];
      if (seen <= 0) return;
      const { x, y } = placeOf(h, this.size), reach = s * 1.75;
      const hole = q.createRadialGradient(x, y, 0, x, y, reach);
      hole.addColorStop(0, `rgba(0,0,0,${seen})`);
      hole.addColorStop(0.45, `rgba(0,0,0,${seen * 0.85})`);
      hole.addColorStop(1, 'rgba(0,0,0,0)');
      q.fillStyle = hole;
      q.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    });
    g.drawImage(cloud, 0, 0, width, height);
  }

  private paintPlace(g: CanvasRenderingContext2D, place: Place, i: number, x: number, y: number): void {
    const { campaign: c, portraits, game, ships } = this.view!, { hex: s } = this.size, kind = c.kindOf(place), here = sameHex(place, c.state.ark);
    // (The number of a place changes when another is used up, its spot on the map doesn't.)
    const own = c.state.seed % 1000 + place.row * 31 + place.col * 7, ship = (id?: string) => { const cfg = ships.find((q) => q.id === id); return cfg ? portraits.ship(cfg) : null; };
    const wreck = c.rules.dominion[own % Math.max(1, c.rules.dominion.length)];
    if (here) g.globalAlpha = 0.55; // the ark is over it
    if (kind.look === 'planet') picture(g, portraits.planet(game, own, kind.planet), x, y, s * 1.35);
    else if (kind.look === 'mine') for (const [k, dx, dy, big] of [[0, -0.3, -0.05, 0.72], [1, 0.32, 0.14, 0.6], [2, 0.1, -0.42, 0.42]] as const) picture(g, portraits.rock(own + k), x + dx * s, y + dy * s, big * s, own + k);
    else if (kind.look === 'derelict') { g.globalAlpha *= 0.6; picture(g, ship(wreck), x, y, s * 1.2, own); }
    else if (kind.look === 'wrecks') for (const [k, dx, dy] of [[0, -0.32, -0.12], [1, 0.3, 0.2], [2, 0.12, -0.36]] as const) { g.globalAlpha = here ? 0.35 : 0.6; picture(g, ship(c.rules.dominion[(own + k) % Math.max(1, c.rules.dominion.length)]), x + dx * s, y + dy * s, s * 0.62, own + k * 2); }
    else guardsOf(c, place).slice(0, 2).forEach((id, k) => picture(g, ship(id), x + (k ? 0.34 : -0.26) * s, y + (k ? 0.18 : -0.12) * s, s * (k ? 0.75 : 0.95), -QUARTER_TURN));
    g.globalAlpha = 1;
    if (place.held) { g.beginPath(); g.arc(x, y, s * 0.72, 0, FULL_TURN); g.strokeStyle = OURS; g.lineWidth = 2; g.stroke(); }
    const fact = factOf(c, place);
    if (fact) write(g, fact.text, x, y - s * 0.56, s * 0.28, TONES[fact.tone], true);
    write(g, place.name, x, y + s * 0.82, s * 0.3, place.held ? OURS : INK, false, s * 1.75);
  }
}

/** `from` a bit closer to `to`, and there once it is close. */
function follow(from: number, to: number, dt: number): number {
  const next = approach(from, to, RATE, dt);
  return Math.abs(to - next) < 0.01 ? to : next;
}

/** The sky's pixels, bottom row first and to be blended over space (skyPixels), as a picture. */
function skyPicture(bands: Uint8ClampedArray[]): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas'), W = Math.round((SKY_ROWS * SKY_W) / SKY_H), g = canvas.getContext('2d');
  if (!g) return null;
  canvas.width = W;
  canvas.height = SKY_ROWS;
  const image = g.createImageData(W, SKY_ROWS), space = [1, 3, 5].map((i) => parseInt(EMPTY_SPACE.slice(i, i + 2), 16));
  let row = SKY_ROWS;
  for (const band of bands) for (let at = 0; at < band.length; at += W * 4) {
    row--;
    for (let x = 0; x < W * 4; x += 4) {
      const through = 1 - band[at + x + 3] / 255, to = row * W * 4 + x;
      for (let k = 0; k < 3; k++) image.data[to + k] = band[at + x + k] + space[k] * through;
      image.data[to + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

function outline(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (FULL_TURN * (i + 0.5)) / 6;
    g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * size, y + Math.sin(a) * size);
  }
  g.closePath();
}

/** A portrait `size` across, turned clockwise from nose up. Nothing until it is there. */
function picture(g: CanvasRenderingContext2D, what: { canvas: HTMLCanvasElement } | null, x: number, y: number, size: number, turn = 0): void {
  if (!what) return;
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  g.drawImage(what.canvas, -size / 2, -size / 2, size, size);
  g.restore();
}

function glow(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: Color): void {
  const light = g.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(1, 'rgba(95,168,255,0)');
  g.fillStyle = light;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Words around a spot, with a dark edge so that they can be read over anything. `within`: a long name is drawn narrower to fit. */
function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: Color, bold = false, within?: number): void {
  g.font = `${bold ? 700 : 500} ${clamp(size, 10.5, 18)}px system-ui, sans-serif`;
  if (text === '?') g.font = `700 ${size}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = 3.5;
  g.strokeStyle = 'rgba(4,7,15,0.85)';
  g.strokeText(text, x, y, within);
  g.fillStyle = color;
  g.fillText(text, x, y, within);
}
