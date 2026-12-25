// A campaign in the real game (test/bare-game.ts): the menu, the map with its keys and words, battles, their results and
// what is kept for later. (Its rules: test/campaign.test.ts. Drawing, layout and clicks: e2e/campaign.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { hexAt, mapSize, placeOf } from '../src/campaign-map.ts';
import { asPicture } from '../src/portraits.ts';
import { hexesOf } from '../src/hex.ts';
import type { Campaign, Place } from '../src/campaign.ts';

const KEPT = 'kirbyMelee.campaign';

/** A campaign on the map, always the same one. */
async function campaign(options?: Parameters<typeof openGame>[0]): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame(options);
  p.game.setMode('campaign');
  p.game.newCampaign(7);
  return { p, c: p.game.campaign! };
}
/** Put the ark at the first place of a kind. */
function arkAt(p: BareGame, c: Campaign, look: string): Place {
  const place = c.state.places.find((x) => c.kindOf(x).look === look)!;
  Object.assign(c.state, { ark: { row: place.row, col: place.col }, moved: 0, acted: false });
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  p.game.mapCursor = null;
  p.game.render();
  return place;
}
/** Destroy these ships of the battle, and play on to its result. */
function lose(p: BareGame, ...ships: number[]): void {
  const world = p.game.world!;
  world.ships.forEach((s, i) => { if (!ships.includes(i)) s.invuln = 99; }); // (from whatever is flying about)
  p.destroy(...ships);
}

test('the menu offers a new campaign, then the one under way', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  assert.match(p.text('campaign-panel'), /^A new campaign/);
  assert.equal(p.text('btn-fight'), 'Set off (Enter)');
  assert.equal(p.all('data-player').length, 0);
  p.press('Enter');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  assert.match(p.text('campaign'), /Turn 1/);
  p.press('Escape');
  assert.equal(p.game.overlay, 'menu');
  assert.match(p.text('campaign-panel'), /^Your campaign ?Turn 1\. 3 ships, 40 metal, 60 crew, 0 places held\. Alarm 0 of 20\./);
  assert.equal(p.text('btn-fight'), 'Continue (Enter)');
  const { seed } = p.game.keptCampaign!.state;
  p.press('Enter');
  assert.equal(p.game.campaign!.state.seed, seed);
});

test('a campaign goes on where it was after the page is closed, and one that can\'t be read is a new one', async () => {
  const { p, c } = await campaign();
  p.game.onMap((x) => x.build('iron_swarm'));
  const saved = { [KEPT]: localStorage.getItem(KEPT)! };
  const again = await openGame({ saved });
  assert.deepEqual(again.game.keptCampaign!.state, c.state);
  assert.equal((await openGame({ saved: { [KEPT]: '{"seed":' } })).game.keptCampaign, null);
});

test('the keys move over the map, and Enter goes there', async () => {
  const { p, c } = await campaign(), { row, col } = c.state.ark;
  p.press('KeyD');
  assert.deepEqual(p.game.cursor, { row, col: col + 1 });
  assert.match(p.buttons('map-panel')[0], /^Move here/);
  p.press('KeyS');
  p.press('KeyW');
  p.press('Enter');
  assert.deepEqual(c.state.ark, { row, col: col + 1 });
  assert.equal(p.game.mapCursor, null, 'on to where the ark is');
  for (let i = 0; i < 30; i++) p.press('KeyA');
  assert.equal(p.game.cursor.col, 0, 'not off the map');
});

test('Enter ends the turn where there is nothing to do', async () => {
  const { p, c } = await campaign();
  assert.match(p.buttons('map-panel')[0], /^End turn/);
  p.press('Enter');
  assert.equal(c.state.turn, 2);
  assert.match(p.text('campaign'), /Turn 2/);
});

test('building ships: what each takes, until the docks are full', async () => {
  const { p, c } = await campaign();
  p.game.showBuildList(true);
  assert.match(p.text('map-panel'), /3 of 6 docks are free\..*Iron Swarm ?14 ?14 metal, 8 crew/);
  p.game.onMap((x) => x.build('iron_swarm'));
  assert.equal(c.state.fleet.length, 4);
  c.state.metal = 0;
  p.game.render();
  assert.equal([...p.html('id="map-panel"').matchAll(/disabled=""/g)].length, c.state.blueprints.length);
  c.state.metal = c.state.crew = 500;
  for (let i = 0; i < 5; i++) p.game.onMap((x) => x.build('iron_swarm'));
  assert.match(p.text('map-panel'), /All docks are taken/);
  p.game.pointAt(c.state.ark);
  assert.match(p.text('fleet'), /6 of 6 docks.*Iron Swarm8 \/ 8 You.*Reserve/);
});

test('the panel tells what is known of a hex, and no more', async () => {
  const { p, c } = await campaign();
  const read = (at: { row: number; col: number }) => { p.game.pointAt(at); return p.text('hex-info'); };
  const signal = c.state.places.find((x) => c.isNoticed(x) && !c.isSeen(x))!, dark = hexesOf(c.rules.map).find((h) => !c.isSeen(h) && !c.placeAt(h) && h.col !== c.state.flagship.col)!;
  assert.match(read(signal), /^A signal/);
  assert.match(read(dark), /^Unexplored/);
  assert.match(read(c.state.flagship), /^The flagship.*Crew ?\d+.*Weakened by ?0 of \d worlds/);
  const hidden = c.state.places.find((x) => !c.isNoticed(x));
  if (hidden) assert.match(read(hidden), /^Unexplored/);
  const planet = arkAt(p, c, 'planet');
  assert.match(p.text('hex-info'), new RegExp(`^${planet.name}.*to beat`));
  assert.equal(p.all('data-tip-ship').length, planet.guards[0].length + c.state.fleet.length);
});

test('a battle won: the ships that are lost are gone, crew stays as it is, and the planet is held', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet'), foes = planet.guards[0].length;
  p.press('Enter');
  const { game } = p, world = game.world!;
  assert.deepEqual([game.state, game.overlay, world.ships.length], ['playing', null, 3 + foes]);
  assert.deepEqual(world.ships.map((_, i) => game.playerName(i)).slice(0, 4), ['You', 'Wing 2', 'Wing 3', 'Dominion 1']);
  assert.deepEqual(game.fightCrowd!.map((x) => x.human).slice(0, 4), [true, false, false, false]);
  world.ships[0].crew = 5;
  lose(p, 1, ...planet.guards[0].map((_, i) => 3 + i));
  assert.match(p.text('over'), /^Battle won ?2 ships left\.You got .*You lost the Chrome Raider\./);
  assert.match(p.text('over'), /Your fleet.*The Dominion/);
  assert.deepEqual(p.buttons('over').slice(0, 2), ['To the map (Enter)', 'To the menu (Esc)']);
  assert.deepEqual(c.state.fleet, [{ id: 'iron_swarm', crew: 5 }, { id: 'starwing_brawler', crew: c.state.fleet[1].crew }]);
  p.tick(60);
  p.press('Enter');
  assert.equal(game.overlay, 'campaign');
  assert.match(p.text('hex-info'), new RegExp(`^${planet.name} ?Yours\\.`));
  assert.match(p.text('map-news'), /^You got/);
  const [, brawler] = c.state.fleet;
  game.onMap((x) => x.lead(brawler));
  assert.match(p.text('fleet'), /2 of 6 docks ?Starwing Brawler.*You.*Iron Swarm5 \/ 8 Wing ?Crew \+3 ?Lead/);
});

test('a battle that nobody survives says so, and the way is clear', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  p.press('Enter');
  lose(p, ...p.game.world!.ships.keys());
  assert.match(p.text('over'), /^Nobody is left ?The ark falls back, without a ship left\. Build more\./);
  assert.deepEqual([c.state.fleet, planet.guards[0], planet.held], [[], [], false]);
});

test('the crew flies in the player\'s place, if they say so', async () => {
  const { p, c } = await campaign();
  p.game.setCrewFlies(true);
  assert.doesNotMatch(p.text('fleet'), /You\b/);
  arkAt(p, c, 'planet');
  p.press('Enter');
  assert.equal(p.game.playerName(0), 'Wing 1');
  const { x, y } = p.game.world!.ships[0];
  p.tick(120);
  assert.notDeepEqual([p.game.world!.ships[0].x, p.game.world!.ships[0].y], [x, y]);
  assert.ok(!p.game.fightCrowd!.some((s) => s.human));
});

test('a battle that is left half way waits on the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.press('Enter');
  p.tick(30);
  p.press('Escape');
  assert.match(p.text('pause'), /Leave the battle/);
  p.game.quitMatch();
  assert.equal(p.game.state, 'menu');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual(p.buttons('map-panel').slice(0, 1), ['Fly the battle (Enter)']);
  p.tick(60);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('the flagship beaten wins the campaign, and the next one is new', async () => {
  const { p, c } = await campaign();
  c.state.ark = { ...c.state.flagship };
  p.game.render();
  assert.match(p.buttons('map-panel')[0], /^Attack the flagship/);
  p.press('Enter');
  const { ships, sides } = p.game.world!;
  assert.ok(ships[3].cfg.crew > 100, 'stronger than the ship it is made of');
  lose(p, ...ships.flatMap((_, i) => (sides[i] ? [i] : [])));
  assert.match(p.text('over'), /^The galaxy is free!/);
  assert.equal(p.buttons('over')[0], 'New campaign (Enter)');
  p.game.showMenu();
  assert.match(p.text('campaign-panel'), /^A new campaign/);
  p.tick(60);
  p.press('Enter');
  assert.equal(p.game.campaign!.state.turn, 1);
});

test('the alarm full and no ship left: the ark is lost without a battle', async () => {
  const { p, c } = await campaign();
  Object.assign(c.state, { alarm: c.rules.alarm.max, fleet: [] });
  p.game.render();
  p.press('Enter');
  assert.match(p.text('over'), /^The ark is lost/);
  assert.doesNotMatch(p.text('over'), /Your fleet|Watch replay/);
});

test('the map fits its room, and the hex under the pointer is the one drawn there', () => {
  const map = { width: 14, height: 9 };
  for (const room of [{ width: 940, height: 620 }, { width: 400, height: 900 }, { width: 300, height: 200 }]) {
    const size = mapSize(map, room);
    assert.ok(size.width >= room.width && size.height >= room.height);
    for (const h of hexesOf(map)) {
      const { x, y } = placeOf(h, size);
      assert.ok(x > 0 && x < size.width && y > 0 && y < size.height);
      assert.deepEqual(hexAt(map, size, x + size.hex * 0.4, y - size.hex * 0.4), h);
    }
    assert.equal(hexAt(map, size, -size.hex, 0), null);
  }
});

test('a picture of what the GPU drew: the right way up, and as bright at its soft edges as inside', () => {
  const dim = Math.round(255 * 0.5 ** (1 / 2.2)); // half a white pixel over nothing
  const drawn = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, dim, dim, dim, 128, 0, 0, 0, 0]); // two rows of two, the bottom one first
  assert.deepEqual([...asPicture(drawn, 2)], [255, 255, 255, dim, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0]);
});
