// Melees: online matches of two to four players at once. Who has which seat (src/melee.ts), what everyone sees of the picker,
// and matches, in which the computer flies for whoever is lost until they are back. Rooms as in test/online-session.test.ts;
// the keys on their way, and who is waited for, are in test/lockstep-company.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, wait, type Room, type RoomLink } from './room.ts';
import { SPECTATOR } from '../src/net.ts';
import { hashWorld } from '../src/netstate.ts';
import type { FakeGame } from './fakes/game.ts';
import type { TweakFiles } from '../src/types.ts';

/** A room with this many people, where the host has just picked a melee. */
async function melee(people: number, { names = true, host }: { names?: boolean; host?: TweakFiles } = {}): Promise<Room & { ends: RoomLink[] }> {
  const r = await room({ host, guest: host }), ends: RoomLink[] = [];
  const seated = [r.host, r.guest];
  for (let i = 2; i < people; i++) {
    const g = await browser(host);
    seated.push(g);
    if (names) g.myName = 'ABCDE'[i];
    ends.push(r.watch(g, { token: `token-${i}` }));
    ends.at(-1)!.token = `token-${i}`;
  }
  if (names) { r.host.myName = 'A'; r.guest.myName = 'B'; r.host.online!.sayName(); r.guest.online!.sayName(); }
  r.settle();
  r.host.setMode('melee');
  r.settle();
  return Object.assign(r, { ends });
}
const seats = (r: Room) => r.all((g) => g.online?.me);
const names = (g: FakeGame) => g.crowd.map((p) => p.name).join('');
const teams = (g: FakeGame) => g.crowd.map((p) => p.team.join());
const ready = (r: Room, who: FakeGame[] = r.all((g) => g)) => { for (const g of who) g.online!.setReady(); r.settle(); };
/** Everyone in the match has the same world at the same tick, give or take what is on its way. */
function together(r: Room, who: FakeGame[] = r.all((g) => g)) {
  r.settle();
  const at = Math.min(...who.map((g) => g.online!.lock!.tick));
  assert.ok(at > r.host.online!.lock!.tick - 40, `${at} of ${r.host.online!.lock!.tick}`);
  for (const g of who) { assert.equal(g.state, 'playing'); assert.equal(g.online!.lock!.resyncs, 0); }
  assert.equal(new Set(who.filter((g) => g.online!.lock!.tick === at).map((g) => hashWorld(g.world!))).size, 1);
}

test('in a melee the first four have a seat, the fifth watches, and all see the same players and teams', async () => {
  const r = await melee(5);
  assert.deepEqual(seats(r), [0, 1, 2, 3, SPECTATOR]);
  for (const g of r.all((g) => g)) {
    assert.equal(g.mode, 'melee');
    assert.equal(names(g), 'ABCD');
    assert.deepEqual(teams(g), teams(r.host));
    assert.deepEqual(g.crowd.map((p) => p.budget), [60, 60, 60, 60]);
  }
  assert.equal(r.host.online!.watcherCount, 1);
});

test('each player draws their own team, which the others see', async () => {
  const r = await melee(3);
  const third = r.watchers[0], before = teams(third);
  third.reroll(0); // (not theirs)
  assert.deepEqual(teams(third), before);
  for (let i = 0; i < 20 && teams(third)[2] === before[2]; i++) third.reroll(2);
  r.settle();
  assert.notEqual(teams(third)[2], before[2]);
  for (const g of r.all((g) => g)) assert.deepEqual(teams(g), teams(third));
});

test('only the host changes the mode, the hazards and the budgets of a melee, and a new budget draws a new team and takes back ready', async () => {
  const r = await melee(3), third = r.watchers[0];
  for (const g of [r.guest, third]) { g.setMode('duel'); g.setHazardLevel('high'); g.stepBudget(g.online!.me, 1); }
  r.settle();
  for (const g of r.all((g) => g)) assert.deepEqual([g.mode, g.hazardLevel, g.crowd[2].budget], ['melee', 'normal', 60]);
  ready(r, [third]);
  assert.ok(r.host.crowd[2].ready);
  r.host.stepBudget(2, 1);
  r.settle();
  for (const g of r.all((g) => g)) {
    assert.deepEqual(g.crowd.map((p) => p.budget), [60, 60, 65]);
    assert.ok(!g.crowd[2].ready);
    assert.deepEqual(teams(g), teams(third));
  }
  ready(r, [third]);
  r.host.setHazardLevel('high');
  r.settle();
  assert.deepEqual(r.all((g) => [g.hazardLevel, !!g.crowd[2].ready]), [['high', false], ['high', false], ['high', false]]);
});

test('a duel setting that crosses the host\'s switch to a melee gives way to it', async () => {
  const r = await room();
  r.host.setMode('melee');
  r.guest.setMode('team');
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['melee', 'melee']);
  assert.deepEqual(seats(r), [0, 1]);
  r.host.setMode('duel');
  r.settle();
  r.guest.setMode('team'); // theirs to change again
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['team', 'team']);
});

test('a melee starts once everyone is ready, and all four fly in the same fight', async () => {
  const r = await melee(5), players = [r.host, r.guest, ...r.watchers.slice(0, 2)];
  ready(r, players.slice(0, 3));
  assert.deepEqual(r.all((g) => g.state), ['menu', 'menu', 'menu', 'menu', 'menu']);
  ready(r, players.slice(3));
  const start = teams(r.host);
  for (const [i, g] of players.entries()) g.held = { thrust: i % 2 === 0, left: i === 3, right: i === 1, primary: i > 1, secondary: false };
  r.run(120);
  together(r);
  for (const g of r.all((g) => g)) {
    assert.deepEqual(g.world!.fleets.map((f) => f.map((s) => s.id).join()), start);
    assert.deepEqual(g.fightNames, ['A', 'B', 'C', 'D']);
    assert.ok(g.world!.ships.every((s, i) => s.thrusting === (i % 2 === 0) || !s.alive));
  }
  assert.deepEqual(players.map((g) => g.playersHere()), [[0], [1], [2], [3]]);
});

/** Play until the melee is over everywhere, with nobody flying but the computers. */
function finish(r: Room) {
  for (const s of r.host.world!.ships.slice(1)) { s.crew = 1; }
  r.host.world!.ships.slice(1).forEach((s) => { (r.host.world!.fleets as unknown as unknown[][])[s.player].length = s.nth + 1; s.crew = 0; s.alive = false; });
  r.runUntil(() => r.all((g) => g).every((g) => !g.online || g.state === 'over'), 'the melee is over');
}

test('everyone sees the host\'s result, and a rematch starts once all are ready again', async () => {
  const r = await melee(4);
  ready(r);
  r.run(30);
  finish(r);
  assert.deepEqual(r.all((g) => g.world!.winner), [0, 0, 0, 0]);
  assert.deepEqual(seats(r), [0, 1, 2, 3]);
  ready(r, [r.host, r.guest]);
  assert.deepEqual(r.all((g) => g.state), ['over', 'over', 'over', 'over']);
  ready(r, r.watchers);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing', 'playing']);
  r.run(60);
  together(r);
});

test('whoever leaves the picker is gone, those after them move up with their own team, and another can come', async () => {
  const r = await melee(5), [third, fourth, fifth] = r.watchers, mine = fourth.crowd[3].team;
  third.leaveOnline();
  r.settle();
  assert.equal(names(r.host), 'ABDE');
  assert.deepEqual([fourth.online!.me, fifth.online!.me], [2, 3]);
  assert.equal(fourth.crowd[2].team, mine);
  assert.deepEqual(teams(fourth), teams(r.host));
  // The first to have joined leaves too: the room goes on without anyone in the way.
  r.guest.leaveOnline();
  r.settle();
  assert.equal(names(r.host), 'ADE');
  assert.equal(r.host.awaiting, null);
  const sixth = await browser();
  sixth.myName = 'F';
  r.watch(sixth);
  r.settle();
  assert.equal(names(r.host), 'ADEF');
  assert.equal(sixth.online!.me, 3);
  const here = [r.host, fourth, fifth, sixth];
  ready(r, here);
  r.run(60);
  together(r, here);
});

test('the host fills seats with computers, which are always ready, and one makes room for a person who comes', async () => {
  const r = await melee(2);
  r.guest.online!.melee?.addComputer(); // (a guest has none to add)
  r.host.online!.melee!.addComputer();
  r.host.online!.melee!.addComputer();
  r.host.online!.melee!.addComputer(); // no more seats
  r.host.setSkill(3, 'hard');
  r.guest.setSkill(2, 'easy'); // (not theirs)
  r.settle();
  for (const g of r.all((g) => g)) assert.deepEqual(g.crowd.map((p) => [p.human, p.skill]), [[true, 'normal'], [true, 'normal'], [false, 'normal'], [false, 'hard']]);
  const third = await browser();
  r.watch(third);
  r.settle();
  assert.deepEqual(r.host.crowd.map((p) => p.human), [true, true, false, true]);
  r.host.online!.melee!.removeComputer(1); // (a person)
  ready(r);
  r.run(200);
  together(r);
  const moved = r.host.world!.ships[2];
  assert.ok(r.host.recording!.steps > 0 && Array.from({ length: 100 }, (_, i) => r.host.recording!.at(i, 2)).some((k) => k.thrust || k.left || k.right || k.primary), `the computer flies ${moved.cfg.id}`);
});

test('taking away the last computer that kept others waiting starts nothing by itself with nobody left to fight', async () => {
  const r = await melee(2);
  r.guest.leaveOnline();
  r.settle();
  r.host.online!.setReady();
  assert.equal(r.host.state, 'menu');
  r.host.online!.melee!.addComputer();
  r.host.online!.setReady();
  assert.equal(r.host.state, 'playing'); // alone with a computer, in an open room
  r.host.tick(0.5);
  assert.ok(r.host.online!.lock!.tick > 10);
});

test('the computer flies for a player who lost the connection, until they are back in the same seat', async () => {
  const r = await melee(4), [third, fourth] = r.watchers;
  ready(r);
  r.run(60);
  r.ends[0].drop();
  r.settle();
  assert.equal(third.joining, 'TEST', 'their page joins again by itself');
  const others = [r.host, r.guest, fourth];
  r.run(120);
  together(r, others);
  assert.ok(r.host.crowd[2].lost);
  assert.match(r.host.toastText!, /^C lost the connection, so the computer flies/);
  const back = await browser();
  back.myName = 'C';
  r.watchers.splice(0, 1, back);
  r.watch(back, { token: 'token-2' });
  r.watchers.pop();
  r.settle();
  assert.deepEqual([back.online!.me, back.state, back.online!.flies], [2, 'playing', 2]);
  assert.ok(!r.host.crowd[2].lost);
  back.held = { thrust: true, left: false, right: false, primary: false, secondary: false };
  r.run(60);
  together(r, [...others, back]);
  assert.ok(r.host.recording!.at(r.host.recording!.steps - 1, 2).thrust, 'they fly again');
});

test('so it does for the first who joined, whose connection is another kind', async () => {
  const r = await melee(3);
  r.hostLink.token = r.guestLink.token = 'token-1';
  r.host.online!.melee!.seats[1].token = 'token-1';
  ready(r);
  r.run(60);
  r.guestLink.drop();
  r.settle();
  r.run(60);
  const back = await browser();
  r.watch(back, { token: 'token-1' });
  r.settle();
  assert.deepEqual([back.online!.me, back.state], [1, 'playing']);
  r.run(60);
  together(r, [r.host, ...r.watchers]);
});

test('whoever comes in the middle of a melee watches it, and has a seat after it', async () => {
  const r = await melee(3);
  ready(r);
  r.run(60);
  const late = await browser();
  r.watch(late, { token: 'nobody has had this one' });
  r.settle();
  assert.deepEqual([late.online!.me, late.state], [SPECTATOR, 'playing']);
  r.run(30);
  together(r);
  finish(r);
  assert.equal(late.online!.me, 3);
  ready(r);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing', 'playing']);
});

test('a player who is still gone when the melee ends has lost their seat, and those after them still see its end', async () => {
  const r = await melee(4);
  ready(r);
  r.run(30);
  r.ends[0].drop();
  r.settle();
  r.watchers.splice(0, 1);
  finish(r);
  assert.equal(names(r.host), 'ABD');
  assert.equal(r.watchers[0].online!.me, 2);
  assert.equal(r.watchers[0].online!.flies, 3);
  assert.deepEqual(r.all((g) => g.world!.winner), [0, 0, 0]);
});

test('a guest who looks elsewhere is flown for, without a pause, and goes on when they look again', async () => {
  const r = await melee(3), third = r.watchers[0];
  ready(r);
  r.run(60);
  third.hide();
  r.settle();
  r.run(300);
  assert.ok(!r.host.onlinePaused);
  assert.ok(r.host.crowd[2].lost);
  third.hide(false);
  r.settle();
  assert.ok(!r.host.crowd[2].lost);
  r.run(30);
  together(r);
});

test('the host looking elsewhere pauses the melee for everyone, as its page plays it', async () => {
  const r = await melee(3);
  ready(r);
  r.run(60);
  r.host.hide();
  r.settle();
  r.run(10);
  assert.deepEqual([r.guest.onlinePaused, r.watchers[0].onlinePaused], [true, true]);
  r.host.hide(false);
  r.settle();
  r.watchers[0].togglePause();
  r.run(30);
  assert.ok(!r.host.onlinePaused, 'anyone can go on');
});

test('a melee does not wait for ever for a player who never says a word', async () => {
  const r = await melee(3), third = r.watchers[0];
  third.online!.setReady();
  ready(r, [r.host, r.guest]);
  const tick = third.tick;
  third.tick = () => {};
  r.run(300);
  assert.equal(r.host.online!.lock!.tick, 0);
  r.run(400);
  assert.ok(r.host.online!.lock!.tick > 0);
  // ...and has them back once they do.
  third.tick = tick;
  wait(3000);
  r.run(60);
  together(r);
  assert.ok(!r.host.crowd[2].lost);
});

test('back to duels: the first who joined plays, the others watch', async () => {
  const r = await melee(4);
  r.host.setMode('duel');
  r.settle();
  assert.deepEqual(seats(r), [0, 1, SPECTATOR, SPECTATOR]);
  assert.deepEqual(r.all((g) => g.mode), ['duel', 'duel', 'duel', 'duel']);
  assert.deepEqual(r.watchers[0].online!.names, ['A', 'B']);
  r.ready();
  r.run(60);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing', 'playing']);
  assert.equal(r.watchers[1].world!.ships.length, 2);
});

test('back to duels with the first who joined gone: the next joins again to play', async () => {
  const r = await melee(4);
  r.guest.leaveOnline();
  r.settle();
  r.host.setMode('duel');
  r.settle();
  assert.equal(r.watchers[0].joining, 'TEST');
  assert.match(r.host.awaiting!.reason, /left/);
  assert.equal(r.watchers[1].online!.me, SPECTATOR);
  r.watchers.shift();
  r.join(await browser());
  r.settle();
  assert.equal(r.host.online!.waiting, false);
});

test('the host\'s new tweaks reach every player of a melee, who are asked again whether they are ready', async () => {
  const r = await melee(3);
  ready(r, [r.guest, r.watchers[0]]);
  const { ships } = r.host.config;
  r.host.useGameConfig({ ...r.host.config, game: { ...r.host.config.game, arena: { ...r.host.config.game.arena, width: 5000 } }, ships, tweaks: 1 });
  r.host.tweaks = { files: { 'config/game.json': { arena: { width: 5000 } } } };
  r.host.online!.configChanged();
  assert.ok(r.host.crowd.every((p) => !p.ready));
  await r.until(() => r.watchers[0].config.game.arena.width === 5000 && r.guest.config.game.arena.width === 5000, 'they have the tweaks');
  assert.deepEqual(seats(r), [0, 1, 2]);
  ready(r);
  r.run(30);
  together(r);
});

test('who looked elsewhere before they had a seat is not taken for away once they look back', async () => {
  const r = await room(), third = await browser();
  r.watch(third);
  third.hide();
  r.settle();
  r.host.setMode('melee');
  r.settle();
  assert.equal(r.host.crowd[2].away, true);
  third.hide(false);
  r.settle();
  assert.equal(r.host.crowd[2].away, false);
});

test('adding a computer takes back the host\'s ready, which nobody was there to answer', async () => {
  const r = await melee(2);
  ready(r, [r.host]);
  r.guest.leaveOnline();
  r.settle();
  r.host.online!.melee!.addComputer();
  assert.deepEqual([r.host.state, r.host.crowd[0].ready], ['menu', false]);
  ready(r, [r.host]);
  assert.equal(r.host.state, 'playing');
});

test('a host\'s picker in a mode that does not exist changes nothing', async () => {
  const r = await melee(2);
  r.hostLink.send({ ...r.host.online!.view(), mode: 'chess' } as unknown as Parameters<typeof r.hostLink.send>[0]);
  r.hostLink.send({ type: 'view', mode: 'chess', hazards: 'low', menu: true, waiting: false, picks: [{}, {}] } as unknown as Parameters<typeof r.hostLink.send>[0]);
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.online!.me, r.guest.hazardLevel], ['melee', 1, 'normal']);
});
