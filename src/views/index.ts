// Which view draws which kind of thing.

import type { Asteroid, Drone, Hazard, Projectile, Ship, Wall, Well, World, Zone } from '../sim.ts';
import { AsteroidView } from './asteroid.ts';
import { FlakView, StormView, WallView, WellView } from './fields.ts';
import { HazardView } from './hazard.ts';
import { DecoyView, PropView } from './props.ts';
import { ShipView } from './ship.ts';
import type { EntityView, ViewHost } from './view.ts';

export { AsteroidView } from './asteroid.ts';
export { ShipView } from './ship.ts';
export { hot, STATUS_COLORS, type EntityView, type GlowMesh, type SolidMesh, type ViewHost } from './view.ts';

/** Anything the renderer draws for a World. */
export type Drawable = Ship | Asteroid | Projectile | Drone | Well | Zone | Wall | Hazard;

/** Everything in the world that gets a view, in the order the views are updated. */
export function drawables(world: World): Drawable[] {
  return [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones, ...(world.wells ?? []), ...(world.zones ?? []), ...(world.walls ?? []), ...(world.hazards ?? [])];
}

/** Build the view for something that has just appeared. */
export function makeView(host: ViewHost, e: Drawable): EntityView<Drawable> {
  const view = build(host, e) as EntityView<Drawable> | undefined;
  if (!view) throw new Error(`nothing draws a ${String(e.kind)}`); // only another browser's world could hold one
  return view;
}

function build(host: ViewHost, e: Drawable) {
  switch (e.kind) {
    case 'ship': return new ShipView(host, e);
    case 'asteroid': return new AsteroidView(host, e);
    case 'well': return new WellView(host, e);
    case 'zone': return e.look === 'flak' ? new FlakView(host, e) : new StormView(host, e);
    case 'wall': return new WallView(host, e);
    case 'hazard': return new HazardView(host, e);
    case 'drone': return e.type === 'decoy' ? new DecoyView(host, e) : new PropView(host, e);
    case 'projectile': return new PropView(host, e);
  }
}
