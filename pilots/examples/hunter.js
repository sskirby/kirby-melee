// A plain pilot, as an example: it keeps out of the central body, turns its nose to where the enemy will be, and fires.
let ship;

function start(match) { ship = match.ship; }

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Seconds until a shot at this speed meets something at (dx, dy) that moves at (vx, vy), or null if it never does. */
function meeting(dx, dy, vx, vy, speed) {
  const a = vx * vx + vy * vy - speed * speed, b = 2 * (dx * vx + dy * vy), c = dx * dx + dy * dy;
  const d = b * b - 4 * a * c;
  if (d < 0 || a === 0) return null;
  const times = [(-b - Math.sqrt(d)) / (2 * a), (-b + Math.sqrt(d)) / (2 * a)].filter((t) => t > 0);
  return times.length ? Math.min(...times) : null;
}

/** Will we hit the central body within two seconds if we only drift? */
function falling(me, body) {
  let { x, y, vx, vy } = me;
  for (let t = 0; t < 2; t += 0.1) {
    const dx = body.x - x, dy = body.y - y, d = Math.hypot(dx, dy);
    if (d < body.r + me.r + 40) return true;
    const pull = body.gm / (d * d * d);
    vx += dx * pull * 0.1; vy += dy * pull * 0.1;
    x += vx * 0.1; y += vy * 0.1;
  }
  return false;
}

function think({ me, enemy, body, shots }) {
  if (falling(me, body)) {
    // Burn away from it, and to the side we are already going.
    const out = Math.atan2(me.y - body.y, me.x - body.x);
    const side = Math.sign((me.x - body.x) * me.vy - (me.y - body.y) * me.vx) || 1;
    const turn = wrap(out + side * 0.8 - me.angle);
    return { turn, thrust: Math.abs(turn) < 1 };
  }
  if (!enemy) return { thrust: false };
  const dx = enemy.x - me.x, dy = enemy.y - me.y, far = Math.hypot(dx, dy);
  const gun = ship.primary;
  const shot = gun.type === 'projectile' ? gun.speed : Infinity;
  const carried = gun.inheritVelocity ? me : { vx: 0, vy: 0 };
  const t = shot === Infinity ? 0 : meeting(dx, dy, enemy.vx - carried.vx, enemy.vy - carried.vy, shot) ?? far / shot;
  const aim = Math.atan2(dy + (enemy.vy - carried.vy) * t, dx + (enemy.vx - carried.vx) * t);
  const turn = wrap(aim - me.angle);
  const range = gun.range ?? shot * gun.lifetime;
  const onTarget = Math.abs(turn) < Math.max(0.04, Math.atan2(enemy.r, far)) && far < range;
  const incoming = shots.some((s) => !s.mine && Math.hypot(s.x - me.x, s.y - me.y) < 200);
  const special = ship.secondary.type === 'shield' ? incoming : onTarget || (ship.secondary.type === 'summon' && far < 900);
  return { turn, thrust: far > range * 0.6 && Math.abs(turn) < 0.6, primary: onTarget, secondary: special && me.energy > ship.energy.max * 0.6 };
}
