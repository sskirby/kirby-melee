// The arena: a rectangle whose edges join up, so leaving one side brings you in
// at the opposite one (a torus). Everything about that wraparound lives here:
// the short way from one point to another, how far apart two things are, and
// folding a position back inside after a move. The simulation, the AI, the
// renderer and the sound all ask the same Arena, so none of them does the
// wrap sums itself.
//
// Positions run from -width/2 to width/2 and -height/2 to height/2, with the
// planet at the origin.

import { angleOf, type Radians } from './angles.ts';
import type { Point } from './entities.ts';

/** Anything round: a point with a radius. */
interface Round extends Point { r: number }

export class Arena {
  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  /** How far it is from a to b along x, the short way round (negative when b is to the left). */
  dx(a: Point, b: Point): number { return this.shortX(b.x - a.x); }

  /** How far it is from a to b along y, the short way round. */
  dy(a: Point, b: Point): number { return this.shortY(b.y - a.y); }

  /** How far apart two points are, the short way round. */
  distance(a: Point, b: Point): number { return Math.hypot(this.dx(a, b), this.dy(a, b)); }

  /** The direction from a to b, the short way round. */
  bearing(a: Point, b: Point): Radians { return angleOf(this.dx(a, b), this.dy(a, b)); }

  /** Whether two round things overlap, or come within `slack` of it. */
  touching(a: Round, b: Round, slack = 0): boolean { return this.distance(a, b) < a.r + b.r + slack; }

  /** A difference in x made the short way round: into [-width/2, width/2]. */
  shortX(d: number): number { return d - this.width * Math.round(d / this.width); }

  /** A difference in y made the short way round. */
  shortY(d: number): number { return d - this.height * Math.round(d / this.height); }

  /** An x that may have left the arena, brought back in at the opposite edge. */
  wrapX(x: number): number { return wrap(x, this.width); }

  /** A y that may have left the arena, brought back in at the opposite edge. */
  wrapY(y: number): number { return wrap(y, this.height); }

  /** Put a point at (x, y), which may be outside the arena. */
  place(p: Point, x: number, y: number): void {
    p.x = this.wrapX(x);
    p.y = this.wrapY(y);
  }

  /** Move a point by (mx, my), coming back in at the opposite edge. */
  shift(p: Point, mx: number, my: number): void {
    p.x = this.wrapX(p.x + mx);
    p.y = this.wrapY(p.y + my);
  }

  /** Put a point `distance` away from `from` in the direction `angle`. `p` may be `from` itself. */
  placeFrom(p: Point, from: Point, angle: Radians, distance: number): void {
    const x = this.wrapX(from.x + Math.cos(angle) * distance);
    p.y = this.wrapY(from.y + Math.sin(angle) * distance);
    p.x = x;
  }

  /** The point `distance` away from `from` in the direction `angle` (behind it when negative). */
  pointFrom(from: Point, angle: Radians, distance: number): Point {
    return { x: this.wrapX(from.x + Math.cos(angle) * distance), y: this.wrapY(from.y + Math.sin(angle) * distance) };
  }
}

/** Wrap a coordinate into [-size/2, size/2). */
function wrap(c: number, size: number): number {
  const half = size / 2;
  return ((((c + half) % size) + size) % size) - half;
}
