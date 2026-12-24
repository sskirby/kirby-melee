// The online lockstep (Lockstep in src/net.ts) with more than two players: the host among several guests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Foresight } from '../src/foresight.ts';
import { Lockstep, SPECTATOR, packInput } from '../src/net.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import type { NetMessage } from '../src/protocol.ts';
import type { Input } from '../src/types.ts';
import { calm, ships } from './arena.ts';

const keys = (held: Partial<Input> = {}): Input => ({ thrust: false, left: false, right: false, primary: false, secondary: false, ...held });
const THRUST = 1, LEFT = 2;
const wire = <T>(m: T): T => JSON.parse(JSON.stringify(m)) as T;
const fight = (players: number) => new World(calm, [2, 5, 7, 11].slice(0, players).map((i) => ships[i]), { seed: 7 });

/** The host and its guests, with nothing lost and a few frames on the way. A frame plays two ticks. */
function company(players: number, way = 2) {
  let frame = 0;
  const mail = Array.from({ length: players }, () => [] as { at: number; from: number; m: NetMessage }[]);
  /** What the host sent to each guest, by kind. */
  const sent = mail.map(() => [] as string[]);
  const held = mail.map(() => keys());
  /** Players whose page stands still: they neither play nor say a word. */
  const still = new Set<number>();
  const sides = mail.map((_, me) => new Lockstep({ world: fight(players), me, delayTicks: 8, hashEvery: 60, send: (m, to) => {
    for (const p of me ? [0] : to ? [to] : mail.keys()) if (p !== me) { mail[p].push({ at: frame + way, from: me, m: wire(m) }); if (!me) sent[p].push(m.type); }
  } }));
  const play = (seconds: number) => {
    for (let f = 0; f < seconds * 60; f++, frame++) sides.forEach((side, me) => {
      if (still.has(me)) return;
      while (mail[me].length && mail[me][0].at <= frame) { const { m, from } = mail[me].shift()!; side.receive(m, from); }
      for (let i = 0; i < 2; i++) side.advance(held[me]);
      while (me && side.backlog > 16) side.advance(held[me]); // it catches up, as in OnlineSession.step
      side.flush();
    });
  };
  /** Every tick's keys, as the host played them. */
  const played: number[][] = [];
  sides[0].onTick = (_t, ...all) => played.push(all);
  return { host: sides[0], sides, held, still, play, played, sent, mail };
}
/** Whether a guest's fight has gone as the host's, up to where the guest is. */
function sameAsHost(host: Lockstep, guest: Lockstep) {
  const behind = guest.tick;
  while (guest.tick < host.tick) { // (all it lacks is on the way)
    host.guests[guest.me - 1].owesAck = true;
    const send = host.send;
    host.send = (m, to) => { if (to === guest.me) guest.receive(wire(m)); };
    host.flush();
    host.send = send;
    while (guest.backlog) assert.ok(guest.advance(keys()));
  }
  assert.ok(guest.tick > behind || guest.tick === host.tick);
  assert.equal(hashWorld(guest.world), hashWorld(host.world));
}

for (const players of [2, 3, 4]) test(`a match of ${players}: everybody's keys steer their own ship, on every screen`, () => {
  const { host, sides, held, play, played } = company(players);
  sides.forEach((_, p) => { held[p] = keys(p % 2 ? { left: true } : { thrust: true, right: p > 1 }); });
  play(3);
  assert.deepEqual(played.at(-1), held.map(packInput));
  for (const guest of sides.slice(1)) {
    assert.ok(host.tick - guest.tick < 20, `player ${guest.me + 1} is ${host.tick - guest.tick} ticks behind`);
    assert.equal(guest.resyncs, 0);
    sameAsHost(host, guest);
  }
});

test('the match begins once every guest is in it', () => {
  const { host, still, play } = company(3);
  still.add(2);
  play(1);
  assert.equal(host.tick, 0);
  still.clear();
  play(1);
  assert.ok(host.tick > 80);
});

test('the match does not wait for a guest who gives up before it begins', () => {
  const { host, still, play } = company(3);
  still.add(2);
  play(1);
  host.leave(2);
  play(1);
  assert.ok(host.tick > 80);
});

test('the others play on while a guest is silent, and its ship lets go of its keys after a second', () => {
  const { host, sides, held, still, play, played } = company(3);
  held[2] = keys({ thrust: true, left: true });
  play(2);
  still.add(2);
  const from = host.tick;
  play(3);
  assert.ok(host.tick - from > 350, `${host.tick - from} ticks in 3 seconds`);
  assert.ok(host.tick - sides[1].tick < 20, 'the other guest keeps up');
  const [soon, later] = [from + 60, from + 200].map((t) => played[t][2]);
  assert.deepEqual([soon, later], [THRUST | LEFT, 0]);
  // It is back: it catches up on what it missed, and its keys count again.
  still.clear();
  play(4);
  assert.equal(played.at(-1)![2], THRUST | LEFT);
  sameAsHost(host, sides[2]);
});

test('with every guest silent, the host waits', () => {
  const { host, still, play } = company(3);
  play(2);
  still.add(1).add(2);
  const from = host.tick;
  play(5);
  assert.ok(host.tick - from < 200, `${host.tick - from} ticks`);
  still.delete(1);
  play(1);
  assert.ok(host.tick - from > 200, 'one of them is enough');
});

test('a guest ten seconds behind is left behind, told nothing more and not listened to, until it joins again', () => {
  const { host, sides, held, still, play, played, sent, mail } = company(3);
  held[2] = keys({ thrust: true });
  play(1);
  const left: number[] = [];
  host.onLeftBehind = (p) => left.push(p);
  still.add(2);
  play(9.5);
  assert.deepEqual(left, []);
  play(1);
  assert.deepEqual(left, [2]);
  sent[2].length = 0;
  play(1);
  assert.deepEqual([...new Set(sent[2])], ['hash'], 'no more ticks'); // (those go to everybody)
  const { tick } = host;
  host.receive({ type: 'in', w: host.seed, t: tick, b: [THRUST, THRUST], at: tick, ack: tick }, 2);
  host.receive({ type: 'resync' }, 2);
  host.guestLooksAway(2);
  play(0.5);
  assert.deepEqual([host.guests[1].theirsTo < host.tick, host.paused, played.at(-1)![2], sent[2].includes('snap')], [true, false, 0, false]);
  // It joins again, and gets the world as it is now.
  const back = sides[2] = new Lockstep({ world: fight(3), me: 2, delayTicks: 8, hashEvery: 60, send: sides[2].send });
  mail[2].length = 0;
  loadWorld(back.world, wire(saveWorld(host.world)));
  back.startAt(host.tick, host.paused, host.pausedBy);
  host.rejoin(2);
  still.clear();
  const from = host.tick;
  play(2);
  assert.ok(host.tick - from > 230, 'nobody waited for it');
  assert.equal(played.at(-1)![2], THRUST);
  assert.equal(back.resyncs, 0);
  sameAsHost(host, back);
});

test('any player can pause for all, and everybody knows who it was', () => {
  const { host, sides, play } = company(4);
  play(1);
  sides[3].request = 'pause';
  play(0.5);
  assert.deepEqual(sides.map((s) => [s.paused, s.pausedBy]), sides.map(() => [true, 3]));
  sides[1].request = 'resume';
  play(0.5);
  assert.deepEqual(sides.map((s) => [s.paused, s.pausedBy]), sides.map(() => [false, 1]));
  host.guestLooksAway(2);
  play(0.5);
  assert.deepEqual(sides.map((s) => [s.paused, s.pausedBy]), sides.map(() => [true, 2]));
});

test('a guest whose fight has gone another way gets the host\'s world, and nobody else does', () => {
  const { host, sides, play, sent } = company(3);
  play(1);
  sides[2].world.ships[0].x += 0.001;
  play(2);
  assert.deepEqual(sides.map((s) => s.resyncs), [0, 0, 1]);
  assert.deepEqual([sent[1].includes('snap'), sent[2].filter((t) => t === 'snap').length], [false, 1]);
  sameAsHost(host, sides[2]);
});

test('a spectator is fed the keys of all four', () => {
  const { host, held, play } = company(4);
  held[3] = keys({ thrust: true });
  const watcher = new Lockstep({ world: fight(4), me: SPECTATOR, delayTicks: 8, hashEvery: 60, send: () => assert.fail('it asked for something') });
  watcher.startAt(0, false, -1);
  host.onTick = (t, ...b) => watcher.receive({ type: 'feed', t, b });
  play(1);
  watcher.receive({ type: 'feed', t: host.tick, b: [0, 0, 0] }); // not whole ticks
  assert.equal(watcher.backlog, host.tick);
  while (watcher.backlog) assert.ok(watcher.advance(keys()));
  assert.equal(hashWorld(watcher.world), hashWorld(host.world));
});

test('what a guest sees ahead of the host\'s word goes by the keys of all the others', () => {
  const { sides, held, play } = company(4, 5);
  held[1] = keys({ left: true });
  held[3] = keys({ thrust: true, right: true });
  play(1);
  const me = sides[2], ahead = new Foresight(me, fight(4), () => {});
  const places = (w: World) => w.ships.map((s) => [s.x, s.y, s.angle, s.energy]);
  const guesses = new Map<number, number[][]>();
  let compared = 0;
  me.onTick = (t) => { const guess = guesses.get(t); if (guess) { compared++; assert.deepEqual(places(me.world), guess, `tick ${t}`); } };
  const seen = (seconds: number) => { for (let f = 0; f < seconds * 60; f++) { ahead.check(); play(1 / 60); ahead.step(1 / 60); guesses.set(ahead.tick, places(ahead.world)); } };
  seen(0.2); // (it finds its pace)
  const { revisions } = ahead;
  seen(1);
  assert.ok(compared > 40, `compared ${compared}`);
  assert.ok(ahead.tick > me.tick, 'it is ahead');
  assert.equal(ahead.revisions, revisions);
  // Another guest does something else: seen once the host says so.
  me.onTick = undefined;
  held[3] = keys();
  seen(1);
  assert.ok(ahead.revisions > revisions);
});
