// What a guest sees of an online game: the fight ahead of the host's word (src/foresight.ts), in a room with a lag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, type Room } from './room.ts';
import { duel } from './arena.ts';
import type { Input } from '../src/types.ts';
import type { World } from '../src/sim.ts';
import type { FakeGame } from './fakes/game.ts';

const WAY = 0.075; // seconds one way
const keys = (held: Partial<Input> = {}): Input => ({ thrust: false, left: false, right: false, primary: false, secondary: false, ...held });

/** A duel under way for a while, with the lag above. */
async function flying(seconds = 5) {
  const r = await room();
  r.ready();
  r.play(seconds, 60, WAY);
  const { online } = r.guest, ahead = online!.ahead!;
  return { r, ahead, lock: online!.lock!, play: (s: number, seen?: () => void) => r.play(s, 60, WAY, seen) };
}
/** Where ship `i` is drawn. */
const drawn = (ahead: { world: World; drift: ReadonlyMap<number, { x: number; y: number }> }, i: number) => {
  const s = ahead.world.ships[i], d = ahead.drift.get(s.id) ?? { x: 0, y: 0 };
  return { x: s.x + d.x, y: s.y + d.y };
};
const places = (w: World) => w.ships.map((s) => [s.x, s.y, s.angle, s.energy]);
/** Notes where the guess had the ships at each tick, and has `check` compare with the truth once it gets there. */
function compare(r: Room<FakeGame, FakeGame>, check: (guess: number[][], truth: number[][], t: number) => void) {
  const { ahead, lock } = r.guest.online!, at = new Map<number, number[][]>(), was = lock!.onTick;
  lock!.onTick = (t, a, b) => { was?.(t, a, b); const g = at.get(t); if (g) check(g, places(lock!.world), t); };
  return () => { at.set(ahead!.tick, places(ahead!.world)); };
}

test('the guest\'s ship answers its keys in the next frame or two, long before the host\'s word on them', async () => {
  const { r, ahead, lock, play } = await flying();
  const turnedIn = (w: World) => { const from = w.ships[1].angle; return () => w.ships[1].angle !== from; };
  const seen = turnedIn(ahead.world), told = turnedIn(lock.world);
  let frames = 0, seenAt = 0, toldAt = 0;
  r.guest.held = keys({ left: true });
  play(1, () => { frames++; if (seen()) seenAt ||= frames; if (told()) toldAt ||= frames; });
  assert.ok(seenAt >= 1 && seenAt <= 2, `seen after ${seenAt} frames`);
  assert.ok(toldAt >= 9, `the host's word came after ${toldAt} frames`);
  assert.equal(r.host.online!.ahead, null);
});

test('while the host holds the same keys, the guess is exactly what comes', async () => {
  const { r, ahead, play } = await flying();
  r.host.held = keys({ thrust: true, left: true });
  play(1);
  let compared = 0;
  const note = compare(r, (guess, truth) => { compared++; assert.deepEqual(guess, truth); });
  const { revisions } = ahead;
  play(1, () => { note(); r.guest.held = keys({ thrust: compared % 20 < 9, right: compared % 30 < 14, primary: compared % 25 < 4 }); });
  assert.ok(compared > 40, `compared ${compared}`);
  assert.equal(ahead.revisions, revisions);
});

test('when the host does something else the guess follows, and its ship glides to its new place', async () => {
  const { r, ahead, lock, play } = await flying();
  const { revisions } = ahead, { arena } = ahead.world;
  let last = drawn(ahead, 0), most = 0, off = 0;
  r.host.held = keys({ thrust: true });
  play(1.5, () => {
    const now = drawn(ahead, 0), s = ahead.world.ships[0];
    most = Math.max(most, Math.hypot(arena.dx(last, now), arena.dy(last, now)) - Math.hypot(s.vx, s.vy) / 60);
    off = Math.max(off, Math.hypot(ahead.drift.get(s.id)?.x ?? 0, ahead.drift.get(s.id)?.y ?? 0));
    last = now;
  });
  assert.ok(ahead.revisions > revisions);
  assert.ok(off > 0.5, `it was ${off} off`);
  assert.ok(most < off / 2, `it moved ${most} further in a frame than it flew`);
  assert.ok(Math.hypot(ahead.drift.get(ahead.world.ships[0].id)!.x, ahead.drift.get(ahead.world.ships[0].id)!.y) < 0.01);
  // And it is the truth, further on.
  const note = compare(r, (guess, truth) => assert.deepEqual(guess, truth));
  play(1, note);
  assert.equal(lock.resyncs, 0);
});

test('a shot of the guest\'s is heard as it is fired, and once; one of the host\'s that nobody could foresee too', async () => {
  const { r, play } = await flying();
  const heard: { id: number; at: number }[] = [];
  let frames = 0;
  r.guest.happened = (ev) => { if (ev.type === 'ability') heard.push({ id: ev.id, at: frames }); };
  for (const [i, g] of [r.host, r.guest].entries()) {
    heard.length = frames = 0;
    g.held = keys({ primary: true });
    play(1.5, () => { frames++; g.held = keys(); });
    assert.deepEqual(heard.map((h) => h.id), [r.guest.world!.ships[i].id]);
    if (i) assert.ok(heard[0].at <= 1, `after ${heard[0].at} frames`);
  }
});

test('nobody is seen to lose their ship before the host says so', async () => {
  const { r, ahead, lock, play } = await flying();
  const booms: { x: number; y: number; frame: number }[] = [];
  let frame = 0;
  const [mine] = [ahead.world.ships[1]];
  r.guest.happened = (ev) => { if (ev.type === 'explosion' && ev.what === 'ship') booms.push({ x: ev.x, y: ev.y, frame }); };
  // The guess alone has us hit: with a blow that never came.
  ahead.world.damageShip(mine, 1000);
  assert.equal(mine.alive, true);
  play(0.5, () => frame++);
  assert.deepEqual([booms.length, mine.alive, mine.crew], [0, true, mine.crewMax]);
  // And then both sides.
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[1], 1000);
  assert.equal(booms.length, 1);
  assert.deepEqual([booms[0].x, booms[0].y], [mine.x, mine.y], 'where the ship is seen');
  play(0.1);
  assert.equal(mine.alive, false);
  assert.equal(lock.resyncs, 0);
  play(4);
  assert.deepEqual([r.guest.state, booms.length], ['over', 1]);
});

test('a ship that a guess leaves without crew flies on, and says so', () => {
  const { w, s } = duel('talon_interceptor', 'red_marlin');
  w.spares = true;
  w.damageShip(s, 1000);
  assert.deepEqual([s.alive, s.crew, w.spared], [true, 0, true]);
});

test('the guest\'s own pause stops what it sees at once, and going on starts it again', async () => {
  const { r, ahead, play } = await flying();
  r.guest.togglePause();
  const { time } = ahead.world;
  play(0.6);
  assert.ok(ahead.world.time < time + 0.03, `it went on for ${ahead.world.time - time} s`);
  r.guest.togglePause();
  play(1);
  assert.ok(ahead.world.time > time + 0.5);
  play(0.5, compare(r, (guess, truth) => assert.deepEqual(guess, truth)));
});

test('while no word comes the fight goes on for a moment, and then waits', async () => {
  const { r, ahead } = await flying();
  const still: number[] = [];
  let last = ahead.tick, frames = 0;
  r.play(1.5, 60, (at) => (at < 1 ? 5 : WAY), () => { frames++; if (ahead.tick === last) still.push(frames); last = ahead.tick; });
  assert.ok(still[0] > 12 && still[0] < 45, `it stood still from frame ${still[0]}`);
});

test('the guest sees a team battle\'s ships drift on after a duel, and then the next duel', async () => {
  const r = await room();
  const teams = r.guest.config.ships.slice(0, 2).map((s) => s.id);
  r.host.setMode('team');
  r.settle();
  for (const g of [r.host, r.guest]) g.pick({ team: teams });
  r.settle();
  r.ready();
  r.play(2, 60, WAY);
  const { ahead } = r.guest.online!;
  assert.equal(r.guest.shown, ahead!.world);
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[1], 1000);
  r.play(6, 60, WAY, () => {
    if (r.guest.state !== 'between') return;
    assert.equal(r.guest.shown, r.guest.online!.ahead!.world);
  });
  assert.equal(r.guest.state, 'between');
  const { time } = ahead!.world;
  r.play(0.2, 60, WAY);
  assert.ok(ahead!.world.time > time);
});
