// What the camera shows: the box it frames round the ships, and how it
// eases toward that box. The renderer's camera follows the ships this way, and
// the simulation follows them the same way (World.sight) to tell whether a
// shower rock is out of everyone's sight, so rocks are only ever removed where
// nobody sees them go. The simulation can't know a player's window, so it
// follows the ships for the widest and the squarest windows the game is played
// in, which between them see all that any other window does.

import { angleOf, type Radians } from './angles.ts';
import type { Arena } from './arena.ts';
import type { Point } from './entities.ts';
import type { World } from './sim.ts';
import type { CameraConfig } from './types.ts';
import { shareClosed } from './curves.ts';
import { exp } from './trig.ts';
import { clamp } from './util.ts';

/** How much faster than it follows the ships the camera zooms out. */
const ZOOM_OUT = 5 / 3;
/** The most it grows by that, as a rate: at 1.5 the view takes just under half a second to double. */
const MAX_ZOOM_OUT = 1.5;

/**
 * A box on the arena: the middle of the ships in it, its full height, how far off that middle its centre is
 * (nowhere, unless the box is too small for all of them), and the way from the first ship in it to each.
 */
interface Frame { x: number; y: number; height: number; shiftX: number; shiftY: number; ways: Way[] }

/** The tallest view that still fits inside the arena both ways, for a window this shape (width / height). */
export function maxViewHeight(arena: Arena, aspect: number): number {
  return Math.min(arena.height, arena.width / aspect);
}

/**
 * What the camera keeps in view: the ships, and a gate that one is about to come through. A ship that explodes too, where it died,
 * so that the explosion stays on screen: until the result shows if that ended the fight, or else for WRECK_SECONDS.
 */
export function framed(world: FramedWorld): Framed[] {
  const { over, endTimer, game } = world, ending = endTimer === null ? 0 : game.match.endDelay - endTimer;
  const things: Framed[] = world.ships.filter((s) => s.alive || (!over && s.lostFor - ending < WRECK_SECONDS));
  for (const g of world.gates) if (g.t > 0 && endTimer === null) things.push({ id: g.id, x: g.x, y: g.y, r: g.r, alive: true });
  return things;
}
type FramedWorld = Pick<World, 'ships' | 'gates' | 'over' | 'endTimer' | 'game'>;

/** How long a wreck stays in view while the fight goes on. */
const WRECK_SECONDS = 1.5;

/** A ship or a gate to frame: `alive` is false for a wreck. */
type Framed = Point & { id: number; r: number; alive: boolean };
/** The way from the first thing framed to the one with this id. */
type Way = Point & { id: number };

/**
 * The view the camera aims for on a window of this shape: both ships (taking
 * the short way across the wrap) with the configured margin round them, no
 * nearer than minViewHeight and no wider than the arena. Null when there are no
 * ships to frame (the camera then shows the whole arena).
 *
 * A survivor flies on from a wreck, and the camera must not lose it for that: with a wreck among them,
 * the way between them stays the one it was (`before`, View.ways), even once the other way round gets
 * shorter, and where a window can't hold both, the ship still alive stays in it.
 */
function frameShips(arena: Arena, ships: readonly Framed[], cam: CameraConfig, aspect: number, before?: readonly Way[]): Frame | null {
  if (!ships.length) return null;
  const a = ships[0], wreck = ships.some((s) => !s.alive), was = wreck && before?.[0]?.id === a.id ? before : null;
  // (A ship or gate that wasn't there yet comes the way round that is nearest the middle of those that were.)
  const middle = (axis: 'x' | 'y') => { const all = was!.map((w) => w[axis]); return (Math.min(...all) + Math.max(...all)) / 2; };
  let ways: Way[] = ships.map((s) => {
    const x = arena.dx(a, s), y = arena.dy(a, s);
    if (!was) return { id: s.id, x, y };
    const old = was.find((w) => w.id === s.id) ?? { x: middle('x'), y: middle('y') };
    return { id: s.id, x: old.x + arena.shortX(x - old.x), y: old.y + arena.shortY(y - old.y) };
  });
  if (!was && ships.length > 2) ways = arena.closest(ways).map((way, i) => ({ id: ships[i].id, ...way }));
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  ships.forEach(({ r }, i) => {
    const { x, y } = ways[i];
    minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
  });
  const needH = Math.max(maxY - minY + 2 * cam.margin, (maxX - minX + 2 * cam.margin) / aspect);
  const height = Math.min(maxViewHeight(arena, aspect), Math.max(cam.minViewHeight, needH));
  const x = (minX + maxX) / 2, y = (minY + maxY) / 2;
  let shiftX = 0, shiftY = 0;
  if (wreck) {
    let left = -Infinity, right = Infinity, low = -Infinity, high = Infinity; // where the centre has all that is alive in view
    ships.forEach((s, i) => {
      if (!s.alive) return;
      const roomX = Math.max(0, height * aspect / 2 - cam.margin - s.r), roomY = Math.max(0, height / 2 - cam.margin - s.r);
      left = Math.max(left, ways[i].x - roomX); right = Math.min(right, ways[i].x + roomX);
      low = Math.max(low, ways[i].y - roomY); high = Math.min(high, ways[i].y + roomY);
    });
    shiftX = (left > right ? (left + right) / 2 : clamp(x, left, right)) - x;
    shiftY = (low > high ? (low + high) / 2 : clamp(y, low, high)) - y;
  }
  return { x: a.x + x, y: a.y + y, height, shiftX, shiftY, ways };
}

/**
 * Where a camera is looking: its centre and the height of arena it shows. `ways` is the way it takes from
 * the first ship it follows to each of them. The centre is the middle of the ships as the camera follows
 * them, moved by `shiftX`, `shiftY` on a window too small for a wreck and the survivor. The ways and that
 * middle are the same for every window shape, so all of them swing the same way round the arena
 * (but for a dead heat between the two ways, which a camera drawn less often can call differently: issue 174).
 */
export interface View { x: number; y: number; h: number; ways?: Way[]; shiftX?: number; shiftY?: number }

/** The height a view centred here needs to hold all of these ships, with half the usual margin round them, as far as the arena allows. */
function heightToHold(arena: Arena, centre: Point, ships: readonly Framed[], cam: CameraConfig, aspect: number): number {
  let height = 0;
  for (const s of ships) {
    const reach = s.r + cam.margin / 2;
    height = Math.max(height, 2 * (Math.abs(arena.dy(centre, s)) + reach), 2 * (Math.abs(arena.dx(centre, s)) + reach) / aspect);
  }
  return Math.min(height, maxViewHeight(arena, aspect));
}

/**
 * Ease a camera's view `dt` seconds toward these ships (framed), or, with
 * none, toward the whole arena where it is: all the way at once when `snap`.
 * The view's centre is kept inside the arena.
 *
 * The centre trails the ships, most of all when the short way between them flips and it has half the arena to
 * swing across. The camera zooms out meanwhile to hold them both, then settles.
 */
export function follow(view: View, arena: Arena, ships: readonly Framed[], cam: CameraConfig, aspect: number, dt: number, snap = false): void {
  if (Number.isNaN(aspect)) return; // a window of no size has nothing to show, and the view could never ease back from it
  let { shiftX = 0, shiftY = 0 } = view;
  const middle = { x: view.x - shiftX, y: view.y - shiftY };
  const frame = frameShips(arena, ships, cam, aspect, view.ways)
    ?? { ...middle, height: maxViewHeight(arena, aspect), shiftX: 0, shiftY: 0, ways: undefined };
  const k = snap ? 1 : shareClosed(cam.followSpeed, dt);
  middle.x += arena.shortX(frame.x - middle.x) * k;
  middle.y += arena.shortY(frame.y - middle.y) * k;
  shiftX += (frame.shiftX - shiftX) * k;
  shiftY += (frame.shiftY - shiftY) * k;
  // Keep the camera centre inside the arena so the nine copies always cover the view.
  view.x = arena.shortX(middle.x + shiftX);
  view.y = arena.shortY(middle.y + shiftY);
  // (The same rule for every window shape, or one could see past the views of Sight.)
  const height = snap ? frame.height : Math.max(frame.height, heightToHold(arena, view, ships, cam, aspect));
  if (height <= view.h || snap) view.h += (height - view.h) * k;
  else view.h = Math.max(view.h + (frame.height - view.h) * k, Math.min(view.h + (height - view.h) * shareClosed(cam.followSpeed * ZOOM_OUT, dt), view.h * exp(MAX_ZOOM_OUT * dt)));
  view.shiftX = shiftX;
  view.shiftY = shiftY;
  view.ways = frame.ways;
}

/** Ease a player's camera toward the ships of a world: round the arena the same way as the simulation's own cameras (World.sight). */
export function followWorld(view: View, world: FramedWorld & Pick<World, 'arena' | 'sight'>, cam: CameraConfig, aspect: number, dt: number, snap = false): void {
  view.ways = world.sight.wide.ways;
  follow(view, world.arena, framed(world), cam, aspect, dt, snap);
}

/** A ship that is further than this from where it was a frame ago has jumped there... */
const LEAP = 100;
/** ...but for this much for each second the frame took: more than a ship flies. */
const LEAP_SPEED = 1500;

/**
 * What one player of a crowd sees: the view of everyone (followWorld), but no more than `maxViewHeight` of it, where their own
 * ship is. It lies inside the view of everyone, or no further out than room round that ship (when everyone's trails far behind it),
 * which is what the simulation goes by (outOfSight).
 * `slip` is what is left of the last jump, when it turned to another ship, or its own jumped or passed behind the middle, to be eased away.
 */
export class OwnView implements View {
  x = 0; y = 0; h = 0;
  /** The thing it stays with, and the way to it from the middle of everyone. */
  private held: number | undefined;
  private way: Point = { x: 0, y: 0 };
  /** Where it was. */
  private at: Point = { x: 0, y: 0 };
  private slip = { x: 0, y: 0, h: 0 };

  /** Look at `all`, staying with `own` (nothing, for one who only watches: then it is all of it). */
  update(all: View, arena: Arena, own: (Point & { id: number; r: number }) | undefined, cam: CameraConfig, aspect: number, dt: number, snap = false): void {
    if (Number.isNaN(aspect)) return; // (as in `follow`)
    const h = own ? Math.min(all.h, cam.maxViewHeight) : all.h, way = own ? { x: arena.dx(all, own), y: arena.dy(all, own) } : { x: 0, y: 0 };
    // How far off the middle of its own view the ship may be. Within that, the view is the middle of `all`.
    const roomX = Math.max(0, h * aspect / 2 - cam.margin - (own?.r ?? 0)), roomY = Math.max(0, h / 2 - cam.margin - (own?.r ?? 0));
    const x = all.x + way.x - clamp(way.x, -roomX, roomX), y = all.y + way.y - clamp(way.y, -roomY, roomY);
    // Behind the middle of everyone, the ship goes from one edge of its view to the other at once.
    const behind = (now: number, was: number, room: number) => now * was < 0 && Math.min(Math.abs(now), Math.abs(was)) > room;
    const leapt = !!own && arena.distance(own, this.at) > LEAP + LEAP_SPEED * dt;
    if (snap) this.slip = { x: 0, y: 0, h: 0 };
    else if (own && own.id === this.held && (behind(way.x, this.way.x, roomX) || behind(way.y, this.way.y, roomY))) {
      // By way of the ship, which so stays in view, though it can be shorter round the back of the arena.
      this.slip = { x: arena.dx(own, this) - arena.dx(own, { x, y }), y: arena.dy(own, this) - arena.dy(own, { x, y }), h: this.h - h };
    } else if (own?.id !== this.held || leapt) {
      this.slip = { x: arena.shortX(this.x - x), y: arena.shortY(this.y - y), h: this.h - h };
    } else {
      const left = 1 - shareClosed(cam.followSpeed, dt);
      this.slip.x *= left; this.slip.y *= left; this.slip.h *= left;
    }
    this.held = own?.id;
    if (own) this.at = { x: own.x, y: own.y };
    this.way = way;
    this.x = arena.shortX(x + this.slip.x);
    this.y = arena.shortY(y + this.slip.y);
    this.h = h + this.slip.h;
  }
}

/** Whether each player's camera stays with their own ship when everyone doesn't fit: with more than two ships in the fight. */
export const isCrowd = (world: Pick<World, 'ships'>): boolean => world.ships.length > 2;

/** What the camera of whoever flies for `seat` stays with: their ship while the camera has it in view (framed), or the gate their next one comes through. */
export function heldBy(world: FramedWorld, seat: number): Framed | undefined {
  const ship = world.ships.find((s) => s.player === seat), gate = world.gates.find((g) => g.player === seat && g.t > 0);
  return framed(world).find((f) => f.id === ship?.id || f.id === gate?.id);
}

/** The squarest window the game is played in (a desktop window snapped to half a screen); phones held upright are asked to turn sideways. */
export const SQUAREST = 3 / 4;
/** The widest window the game is played in (a 32:9 monitor). */
export const WIDEST = 32 / 9;
/** Room for what a camera shows past these views: shake, a slow screen's longer steps, and what it zooms out over while a rock shrinks away. */
const SLACK = 250;

/**
 * Where every player's camera might be looking, followed in the simulation:
 * the camera on the widest window, which sees furthest sideways, and on the
 * squarest, which sees furthest up and down. Every other window shape's view
 * lies inside the two (its width and height are between theirs, and all of
 * them have the same centre, but for one too narrow or too low for a survivor
 * and a wreck, which shifts toward the survivor and so sees no further on that
 * side than a window that holds both; its zoom can
 * differ from theirs for a moment after a death, well within SLACK).
 */
export interface Sight { wide: View; square: View }

/** Views for a match that is just starting, snapped onto the ships as the camera is. */
export function newSight(arena: Arena, ships: readonly Framed[], cam: CameraConfig): Sight {
  const sight = { wide: { x: 0, y: 0, h: 0 }, square: { x: 0, y: 0, h: 0 } };
  followSight(sight, arena, ships, cam, 0, true);
  return sight;
}

/** Ease the views `dt` seconds toward these ships (framed), as the players' cameras do. */
export function followSight(sight: Sight, arena: Arena, ships: readonly Framed[], cam: CameraConfig, dt: number, snap = false): void {
  follow(sight.wide, arena, ships, cam, WIDEST, dt, snap);
  follow(sight.square, arena, ships, cam, SQUAREST, dt, snap);
}

/**
 * Whether something of radius r at p is out of sight on every player's screen. In a crowd a player's view stays with their own
 * ship (OwnView), so it can reach past the view of everyone, as far as the room round that ship: `crowd` is what they may stay with.
 */
export function outOfSight(arena: Arena, sight: Sight, p: Point & { r: number }, crowd: readonly Framed[] = [], margin = 0): boolean {
  const { wide, square } = sight, dx = arena.dx(wide, p), dy = arena.dy(square, p);
  /** Whether it is on the way from the middle to a ship this far off, or in the room beyond. (`off`: from halfway there.) */
  const onTheWay = (off: number, way: number, s: Framed) => Math.abs(off) <= Math.abs(way) / 2 + margin + s.r + SLACK + p.r;
  return (Math.abs(dx) > wide.h * WIDEST / 2 + SLACK + p.r && !crowd.some((s) => { const way = arena.dx(wide, s); return onTheWay(arena.shortX(dx - way / 2), way, s); }))
    || (Math.abs(dy) > square.h / 2 + SLACK + p.r && !crowd.some((s) => { const way = arena.dy(square, s); return onTheWay(arena.shortY(dy - way / 2), way, s); }));
}

/** Whether something is out of sight in this world. */
export const unseen = (world: World, p: Point & { r: number }): boolean => outOfSight(world.arena, world.sight, p, isCrowd(world) ? framed(world) : [], world.camera.margin);

/** A circle on the screen: its centre and radius in CSS pixels, from the window's top left. */
export interface Spot { x: number; y: number; r: number }

/**
 * Where things of radius r show on a window `width` by `height` pixels whose
 * camera has this view: one spot for each copy of each thing in sight (a thing
 * near an edge of the arena can show at both sides of the screen). The camera
 * looks straight down, so the arena's y goes up the screen.
 */
export function screenSpots(arena: Arena, view: View, width: number, height: number, things: readonly (Point & { r: number })[]): Spot[] {
  const scale = height / view.h, halfW = width / 2 / scale, halfH = view.h / 2;
  const spots: Spot[] = [];
  for (const p of things) {
    const dx = arena.dx(view, p), dy = arena.dy(view, p);
    for (const x of [dx, dx - arena.width, dx + arena.width]) {
      if (Math.abs(x) > halfW + p.r) continue;
      for (const y of [dy, dy - arena.height, dy + arena.height]) {
        if (Math.abs(y) > halfH + p.r) continue;
        spots.push({ x: width / 2 + x * scale, y: height / 2 - y * scale, r: p.r * scale });
      }
    }
  }
  return spots;
}

/** Room to keep between a pointer at the edge of the window and that edge, in CSS pixels: enough to clear the players' panels at the top, and the sound button at the bottom. */
const EDGE_ROOM: EdgeRoom = { side: 80, top: 165, bottom: 75 };
/** In a melee the pointers have names of up to 16 letters, and the others' boxes are under one another at the right (its foot: with a power-up at work on each). */
const CROWD_ROOM: EdgeRoom = { side: 110, top: 45, bottom: 75, corners: { left: { width: 375, height: 235 }, right: { width: 375, height: 235 } } };
/**
 * ...but on a phone, where little of the fight is to be covered, the pointers are right at the edges, over the controls (which touches
 * still reach). Those to ships are only arrows, and there is the pause button at the top. (Its boxes grow past the middle with power-ups at work: it isn't kept clear of that.)
 */
const CROWD_ROOM_PHONE: EdgeRoom = { side: 24, top: 70, bottom: 24, corners: { left: { width: 185, height: 65 }, right: { width: 185, height: 155 } } };
/** ...while the one to a power-up has its name there too. (`side` is for the shortest name: Game.putPointer keeps a longer one on the screen.) */
const POWER_UP_ROOM_PHONE: EdgeRoom = { side: 40, top: 70, bottom: 24, corners: { left: { width: 230, height: 65 }, right: { width: 230, height: 155 } } };
/** `corners`: what to keep the middle of a pointer clear of in the upper corners, besides. */
export interface EdgeRoom { side: number; top: number; bottom: number; corners?: Record<'left' | 'right', { width: number; height: number }> }
/** ...and with two people at one screen, the box of the second is as big as the first's, over the others. (They have a keyboard, so it is no phone.) */
const PAIR_ROOM: EdgeRoom = { ...CROWD_ROOM, corners: { left: { width: 375, height: 235 }, right: { width: 375, height: 355 } } };
/** Partners in a team have their boxes on the same side, so either column can be as long as the right one is without teams. */
const evenRoom = (room: EdgeRoom, height: number): EdgeRoom => ({ ...room, corners: { left: { ...room.corners!.left, height }, right: { ...room.corners!.right, height } } });
const TEAM_ROOM = evenRoom(CROWD_ROOM, 355), TEAM_ROOM_PHONE = evenRoom(CROWD_ROOM_PHONE, 155), POWER_UP_TEAM_ROOM_PHONE = evenRoom(POWER_UP_ROOM_PHONE, 155);
export const crowdRoom = (phone: boolean, of: 'ship' | 'power-up', people = 1, teamed = false): EdgeRoom => (teamed || (phone && !people /* who watches has two boxes on each side */) ? !phone ? TEAM_ROOM : of === 'ship' ? TEAM_ROOM_PHONE : POWER_UP_TEAM_ROOM_PHONE : people > 1 ? PAIR_ROOM : !phone ? CROWD_ROOM : of === 'ship' ? CROWD_ROOM_PHONE : POWER_UP_ROOM_PHONE);
/** In a duel. (Its two panels on a phone end above the pointers there. On the practice range a phone has the buttons that change the ship under the pause button.) */
export const duelRoom = (phone: boolean, practice = false): EdgeRoom => (!phone ? EDGE_ROOM : { ...POWER_UP_ROOM_PHONE, corners: undefined, top: practice ? 112 : POWER_UP_ROOM_PHONE.top });
/** What is at the foot of a phone's screen besides the controls: a replay's timeline, or the online status line with Leave for whoever only watches. */
export type Foot = 'free' | 'status' | 'timeline';
/** A phone's room with that kept clear, and with the line that a power-up at work adds to a player's box (`boosted`). */
export const phoneRoom = (room: EdgeRoom, foot: Foot, boosted: boolean): EdgeRoom => ({ ...room, top: Math.max(room.top, boosted ? 88 : 0), bottom: { free: room.bottom, status: 75, timeline: 118 }[foot] });
/** In a low window (a phone's, whose panels are smaller) the room at the top and bottom is no more than this share of its height. */
const EDGE_ROOM_SHARE = 0.37;

/**
 * Where to put a pointer to a thing that is out of view: at the edge of the window, on the straight line from the middle of
 * it, the short way round the arena. `angle` is the way it points, clockwise from right as CSS turns things. Null while the thing is in view.
 */
export function edgeSpot(arena: Arena, view: View, width: number, height: number, p: Point & { r: number }, room = EDGE_ROOM): { x: number; y: number; angle: Radians } | null {
  if (screenSpots(arena, view, width, height, [p]).length) return null;
  const dx = arena.dx(view, p), dy = -arena.dy(view, p); // down the screen
  const roomX = Math.max(1, width / 2 - room.side), roomY = height / 2 - Math.min(dy < 0 ? room.top : room.bottom, height * EDGE_ROOM_SHARE);
  let k = Math.min(roomX / Math.abs(dx), roomY / Math.abs(dy));
  // Where the line goes into a corner that is taken, by its side or from below.
  const corner = room.corners?.[dx < 0 ? 'left' : 'right'];
  if (corner && dy < 0) k = Math.min(k, Math.max(Math.max(0, width / 2 - corner.width) / Math.abs(dx), Math.max(0, height / 2 - corner.height) / Math.abs(dy)));
  return { x: width / 2 + dx * k, y: height / 2 + dy * k, angle: angleOf(dx, dy) };
}

/** What a pointer keeps at least between itself and the sides of the screen, however long its name, in CSS pixels. */
export const SIDE_GAP = 6;
/** The most room a pointer takes, in CSS pixels: to a ship by name, to one on a phone, where it is only an arrow, and to a power-up. */
const POINTER_WIDTH = { named: 200, arrow: 36, powerUp: 130 }, POINTER_HEIGHT = 24;

/**
 * Move each pointer to a ship that would lie over an earlier one, or over the power-up's (`taken`), down until it is clear of them
 * all, or up where that would take it into the `room` at the foot of a window this big.
 */
export function apart<T extends Point>(spots: readonly T[], { width: across, height }: { width: number; height: number }, phone: boolean, taken: Point | null = null, room = CROWD_ROOM): T[] {
  const placed: T[] = [], width = phone ? POINTER_WIDTH.arrow : POINTER_WIDTH.named, foot = height - Math.min(room.bottom, height * EDGE_ROOM_SHARE);
  // The power-up's may have been moved in from the side to have its name on the screen (Game.putPointer).
  const inward = POINTER_WIDTH.powerUp / 2 + SIDE_GAP, named = taken && { x: clamp(taken.x, inward, across - inward), y: taken.y };
  for (const s of spots) {
    const beside = (p: Point, y: number, apartBy: number) => Math.abs(p.x - s.x) < apartBy && Math.abs(p.y - y) < POINTER_HEIGHT;
    const over = (y: number) => (named && beside(named, y, (width + POINTER_WIDTH.powerUp) / 2)) || placed.some((p) => beside(p, y, width));
    let y = s.y;
    while (over(y)) y++;
    if (y > foot) for (y = s.y; over(y);) y--;
    placed.push({ ...s, y });
  }
  return placed;
}
