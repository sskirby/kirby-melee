// The config editor's work (src/config-edits.ts), without its page: what is drafted, checked, saved and said.
// Its text box, buttons, keys and marks are tested in e2e/editor.spec.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigEdits, SHIP_LIST, type ListedFile } from '../src/config-edits.ts';
import { loadConfig } from '../src/config.ts';
import { CONFIG_VERSION } from '../src/migrations.ts';
import { TWEAKS_KEY, TweakStore, exportTweaks, tweakedReadJson } from '../src/tweaks.ts';
import type { Config, Json, TweakFiles } from '../src/types.ts';
import { readJson, memoryStorage } from './helpers.ts';

const TALON = 'config/ships/talon_interceptor.json', WEDGE = 'config/ships/dominion_wedge.json', TEAMS = 'config/teams.json';

/** The game's files, each read from the disk once. */
const texts = new Map<string, Promise<string>>();
const shipped = async (path: string): Promise<Json> => {
  if (!texts.has(path)) texts.set(path, readJson(path).then((v) => JSON.stringify(v), () => { throw new Error(`Could not load ${path} (404)`); }));
  return JSON.parse(await texts.get(path)!);
};

/** A player's browser: what it has saved, and its tabs. */
class Browser {
  saved = new Map<string, string>();
  storage = memoryStorage(this.saved);
  /** Answers for some of the server's files, in place of the real ones. */
  server: Record<string, () => Json> = {};

  constructor(tweaks?: TweakFiles) { if (tweaks) this.put(tweaks); }

  /** Save these tweaks, as another tab does. */
  put(tweaks: TweakFiles, configVersion = CONFIG_VERSION): void { this.saved.set(TWEAKS_KEY, exported(tweaks, configVersion)); }

  tweaks(): TweakFiles | null { return JSON.parse(this.saved.get(TWEAKS_KEY) ?? 'null')?.files ?? null; }

  /** The config that a page loaded now plays with. */
  async config(): Promise<Config> { return loadConfig(tweakedReadJson((path) => this.read(path), new TweakStore(this.storage).load())); }

  async read(path: string): Promise<Json> { return path in this.server ? this.server[path]() : shipped(path); }

  /** A tab with the editor open on this file. */
  async edit(path?: string): Promise<Tab> {
    const tab = new Tab(this);
    await tab.edits.open(path);
    return tab;
  }
}

class Tab {
  edits: ConfigEdits;
  reloads = 0;
  /** Whether a save may reload the page. */
  mayReload = true;
  failures: string[] = [];
  files: ListedFile[] = [];
  /** Files are answered once this is done. */
  gate: Promise<void> = Promise.resolve();

  constructor(browser: Browser) {
    this.edits = new ConfigEdits({
      view: { showFile() {}, showLoading() {}, showStatus() {}, showFiles: (files) => { this.files = files; } },
      readJson: async (path) => { await this.gate; return browser.read(path); },
      ships: [],
      apply: async () => 'They apply from the next match.',
      mayReload: () => this.mayReload,
      reload: () => { this.reloads++; },
      onFailed: (reason) => { this.failures.push(reason); },
      store: new TweakStore(browser.storage),
    });
  }

  get text(): string { return this.edits.text; }
  get said(): string { return this.edits.said.text; }

  change(from: string | RegExp, to: string): void {
    const text = this.text.replace(from, to);
    assert.notEqual(text, this.text, `no ${from}`);
    this.edits.edit(text);
  }

  crew(n: number): void { this.change(/"crew": \d+/, `"crew": ${n}`); }
  mass(n: number): void { this.change(/"mass": [\d.]+/, `"mass": ${n}`); }

  /** Wait until every save is done. */
  async done(): Promise<void> { while (this.edits.saving) await turn(); }

  async save(accepted?: string[]): Promise<void> { this.edits.save(accepted); await this.done(); }

  /** Save, which must load the page afresh: this tab's editor is gone. */
  async saveAndReload(): Promise<void> {
    await this.save();
    assert.equal(this.said, 'Saved. Reloading...');
    assert.equal(this.reloads, 1);
  }

  /** Save, and come back while that waits for the files held back. */
  async startSave(): Promise<void> { this.edits.save(); await turn(); }

  async import(text: string): Promise<void> { this.edits.import(new Blob([text])); await this.done(); }

  /** Hold back the config files asked for from now on, until the returned function is called, which waits for the saves too. */
  hold(): () => Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.gate = promise;
    return async () => { resolve(); await this.done(); };
  }
}

/** Let everything that can go on now do so. */
const turn = () => new Promise<void>((r) => { setImmediate(r); });
const exported = (files: TweakFiles, configVersion = CONFIG_VERSION): string => JSON.stringify(exportTweaks(files, configVersion));
const busy = (path: string) => () => { throw new Error(`Could not download ${path} (503)`); };
const ship = (config: Config, id: string) => config.ships.find((s) => s.id === id);

test('invalid JSON and configs the game cannot load are refused', async () => {
  const b = new Browser(), tab = await b.edit('config/game.json'), { text } = tab;
  tab.change('"width": 4800', '"width": 4800,,');
  await tab.save();
  assert.match(tab.said, /not valid JSON/);
  assert.ok(tab.edits.said.isError);

  await tab.edits.select(TALON);
  tab.change('"type": "projectile"', '"type": "bogus"');
  await tab.edits.select('config/game.json');
  tab.edits.edit(text);
  await tab.save();
  assert.match(tab.said, /couldn't load this config.*primary\.type must be "projectile", .*, not "bogus"/);
  assert.equal(b.tweaks(), null);
});

test('a null, which would be read as a removed field, is not saved', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.change(/"crew": \d+/, '"crew": null');
  await tab.save();
  assert.match(tab.said, /null values can't be saved \(at crew\)/);
  assert.equal(b.tweaks(), null);
});

test('saving or importing a config with a section that is none is refused', async () => {
  const b = new Browser(), tab = await b.edit('config/game.json');
  await tab.import(exported({ 'config/game.json': { render: 5 } }));
  assert.match(tab.said, /render must be an object, not 5/);
  tab.edits.edit(JSON.stringify({ ...JSON.parse(tab.text), match: [] }));
  await tab.save();
  assert.match(tab.said, /match must be an object, not a list of 0/);
  assert.equal(b.tweaks(), null);
});

test('saving numbers too big to fight with is refused', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.edits.edit(JSON.stringify({ ...JSON.parse(tab.text), radius: 1e308 }));
  await tab.save();
  assert.match(tab.said, /radius is too big a number for the game/);
  assert.equal(b.tweaks(), null);
});

test('two saves in quick succession are both kept', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.mass(9.5);
  await tab.startSave();
  await release();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30, mass: 9.5 } });
  assert.equal(tab.reloads, 1, 'only the last one loads the page afresh');
  assert.equal(ship(await b.config(), 'talon_interceptor')?.mass, 9.5);
});

test('an import while a save is loading replaces it, but not what was typed after', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.edits.import(new Blob([exported({ [TALON]: { crew: 31 } })]));
  await turn();
  tab.mass(9.5);
  const typed = tab.text;
  await release();
  assert.match(tab.said, /^Imported/);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 31 } });
  assert.equal(tab.text, typed);
  assert.equal(tab.reloads, 0);
});

test('an import that waits for a save is not lost to its reload', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.edits.import(new Blob([exported({ [TALON]: { crew: 31 } })]));
  await release();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 31 } });
  assert.equal(tab.reloads, 1);
});

test('an import and a reset both drop the edits made before them', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.mayReload = false;
  tab.crew(30);
  await tab.import(exported({ [TALON]: { crew: 31 } }));
  assert.match(tab.said, /^Imported/);
  assert.match(tab.text, /"crew": 31/);
  tab.crew(32);
  tab.edits.reset();
  await tab.done();
  assert.match(tab.said, /^All tweaks removed/);
  assert.match(tab.text, /"crew": 12/);
  assert.equal(tab.edits.drafts.size, 0);
});

test('edits typed while a save is loading are not lost to a reload, and a reset works at once', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.mass(9.5);
  const typed = tab.text;
  await release();
  assert.match(tab.said, /^Saved\. They apply from the next match/);
  assert.equal(tab.reloads, 0);
  assert.equal(tab.text, typed);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });

  const releaseAgain = tab.hold();
  await tab.startSave();
  tab.edits.reset();
  assert.equal(b.tweaks(), null, 'before the save under way gets its answer');
  await releaseAgain();
  assert.equal(b.tweaks(), null, 'and after');
});

test('saving again before the page has reloaded adds to what was just saved', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.crew(30);
  await tab.save();
  assert.match(tab.said, /Reloading/);
  await tab.edits.select(TEAMS);
  tab.change(/"defaultBudget": \d+/, '"defaultBudget": 41');
  await tab.save();
  assert.match(tab.said, /Reloading/);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });
});

test('a save the browser has no room for says so, and the next one still works', async (t) => {
  const b = new Browser(), tab = await b.edit(TALON);
  t.mock.method(b.storage, 'setItem', () => { throw new Error('The quota has been exceeded.'); }, { times: 1 });
  tab.crew(30);
  await tab.save();
  assert.match(tab.said, /quota/);
  assert.match(tab.failures[0], /quota/);
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
});

test('a misspelt setting is asked about on save and pointed out on import, and does not get in the way of saving another file', async () => {
  const misspelt = { [TALON]: { thurst: 300 } }, says = /talon_interceptor\.json: thurst is not a setting the game knows \(did you mean "thrust"\?\)/;
  const b = new Browser(), tab = await b.edit(TALON);
  tab.edits.edit(JSON.stringify({ ...JSON.parse(tab.text), ...misspelt[TALON] }));
  await tab.save();
  assert.match(tab.said, says);
  assert.ok(tab.edits.said.offer);
  assert.equal(b.tweaks(), null);
  // A friend's tweaks can't be edited before they are in, so those are let in.
  await tab.import(exported(misspelt));
  assert.match(tab.said, /^Imported\. /);
  assert.match(tab.said, says);
  const next = await b.edit(TEAMS);
  next.change('"budgetStep": 5', '"budgetStep": 10');
  await next.saveAndReload();
  assert.deepEqual(b.tweaks(), { ...misspelt, [TEAMS]: { budgetStep: 10 } });
});

test('mistakes the game can live with are saved only when the player says so, and only those', async () => {
  const CONTROLS = 'config/controls.json', b = new Browser(), tab = await b.edit(CONTROLS);
  tab.change('"Escape"', '"Esc"');
  await tab.save();
  assert.match(tab.said, /pause is "Esc", which is not the name of a key \(did you mean "Escape"\?\)/);
  assert.ok(tab.edits.said.offer);
  // Another edit takes the offer back, as it was made for the text as it was.
  tab.change('"KeyM"', '"KeyT"');
  assert.ok(!tab.edits.said.offer);
  await tab.save();
  assert.match(tab.said, /pause is "Esc"[^]*mode is "KeyT", the same key as mute/);
  // One more mistake, made since, is not covered by the offer.
  tab.change('"KeyW"', '"KeyA"');
  await tab.save(tab.edits.doubts);
  assert.match(tab.said, /players\[0\]\.left is "KeyA", the same key as players\[0\]\.thrust/);
  assert.doesNotMatch(tab.said, /Esc/);
  assert.equal(b.tweaks(), null);
  // Accepting that too saves them all.
  await tab.save(tab.edits.doubts);
  assert.match(tab.said, /^Saved\./);
  assert.equal(b.tweaks()?.[CONTROLS].pause, 'Esc');
});

test('a save keeps what another tab saved since the editor opened', async () => {
  const b = new Browser(), tab = await b.edit(TALON), other = await b.edit(TEAMS);
  other.change(/"defaultBudget": \d+/, '"defaultBudget": 41');
  await other.saveAndReload();
  tab.crew(30);
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });
});

test('a save starts again from what another tab saved while it was being checked', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  b.put({ [TEAMS]: { defaultBudget: 41 } });
  await release();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });

  // Nor does it write over tweaks a newer version of the game has saved.
  const releaseAgain = tab.hold();
  tab.crew(31);
  await tab.startSave();
  b.put({ 'config/game.json': {} }, CONFIG_VERSION + 1);
  const newer = b.saved.get(TWEAKS_KEY);
  await releaseAgain();
  assert.match(tab.failures[0], /newer version of the game/);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('tweaks from a newer version of the game are neither saved over nor imported', async () => {
  const b = new Browser({ [TALON]: { crew: 20 } }), tab = await b.edit(TALON);
  await tab.import(exported({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1));
  assert.match(tab.said, /made for a newer version/);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 20 } }, 'the ones there are still saved');

  b.put({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1);
  const newer = b.saved.get(TWEAKS_KEY);
  tab.crew(30);
  await tab.save();
  assert.match(tab.said, /come from a newer version of the game, and this would overwrite them/);
  assert.match(tab.text, /"crew": 30/);
  tab.edits.status('');
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assert.match(tab.said, /this would overwrite them/);
  assert.equal(tab.edits.export(), null);
  assert.match(tab.said, /only that version can export them/);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('importing tweaks from an older version says what they lost, before playing with the rest', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.crew(99); // the import takes the place of this too
  // (Version 2 dropped roasts.minSpeed.)
  await tab.import(exported({ 'config/game.json': { roasts: { minSpeed: 5 } }, [TALON]: { crew: 30 } }, 1));
  assert.match(tab.said, /^Imported\. These were made for an older config format: .*minSpeed.*Press Save & reload to play with them\./s);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
  await tab.saveAndReload();
  assert.equal(ship(await b.config(), 'talon_interceptor')?.crew, 30);
});

test('a setting the game needs comes back when it is deleted, and one it can do without stays out', async () => {
  const b = new Browser(), tab = await b.edit('config/game.json');
  const { render: { starCount }, ...game } = JSON.parse(tab.text);
  tab.edits.edit(JSON.stringify({ ...game, centralBody: { ...game.centralBody, solarFlares: undefined }, render: {} }));
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { 'config/game.json': { centralBody: { solarFlares: null } } });
  const now = (await b.config()).game;
  assert.equal(now.render.starCount, starCount);
  assert.equal(now.centralBody.solarFlares, undefined);
});

test('a ship the game gets later shows up for a player who copied one', async () => {
  const later = 'zealot_lantern', all = await shipped(SHIP_LIST);
  const b = new Browser();
  b.server[SHIP_LIST] = () => ({ ships: all.ships.filter((id: string) => id !== later) });
  const tab = await b.edit(TALON);
  assert.ok(await tab.edits.copyShip('mine'));
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { added: ['mine'] } });
  assert.equal(ship(await b.config(), later), undefined);
  b.server = {};
  const config = await b.config();
  assert.ok(ship(config, later));
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  // In the editor it is a list like any other.
  assert.deepEqual(JSON.parse((await b.edit(SHIP_LIST)).text).ships.slice(-2), [later, 'mine']);
});

test('ships added in two tabs are both kept in the ship list', async () => {
  const b = new Browser(), tab = await b.edit(TALON), other = await b.edit(TALON);
  await tab.edits.copyShip('mine'); // one tab's list is drafted before the other saves, and then saved after
  await other.edits.copyShip('theirs');
  await other.saveAndReload();
  await tab.saveAndReload();
  const config = await b.config();
  assert.equal(ship(config, 'theirs')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
});

test('a ship deleted while its save is under way stays deleted', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  tab.mayReload = false;
  const release = tab.hold();
  await tab.startSave();
  await tab.edits.restoreDefault(); // Delete ship
  await release();
  assert.match(tab.said, /^Saved/);
  await tab.save();
  assert.equal(b.tweaks(), null, 'nothing left that differs from the game');
});

test('a ship taken off the list by hand stays off, even one that a save under way puts there', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  await tab.edits.select(SHIP_LIST);
  tab.change('"iron_swarm",', '');
  tab.mayReload = false;
  const release = tab.hold();
  await tab.startSave();
  tab.change(/,\s*"mine"/, '');
  await release();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { added: ['mine'], removed: ['iron_swarm'] } });
  await tab.save();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { removed: ['iron_swarm'] } });
});

test('a ship taken off the list by hand stays off after a save that could not be applied', async () => {
  const b = new Browser(), tab = await b.edit(TALON), { apply } = tab.edits;
  tab.mayReload = false;
  await tab.edits.copyShip('mine');
  await tab.edits.select(SHIP_LIST);
  tab.edits.apply = async () => { throw new Error('Could not download config/game.json'); };
  await tab.save();
  assert.equal(tab.said, 'Could not download config/game.json');
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { added: ['mine'] } });
  tab.edits.apply = apply;
  tab.change(/,\s*"mine"/, '');
  await tab.save();
  assert.equal(b.tweaks()?.[SHIP_LIST], undefined);
});

test("a ship another tab added and took away again doesn't stop this one saving", async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  const other = await b.edit(TALON);
  await other.edits.copyShip('theirs');
  await other.saveAndReload();
  await tab.edits.open(); // the editor reads what is saved again as it opens
  const again = await b.edit('config/ships/theirs.json');
  await again.edits.restoreDefault();
  await again.saveAndReload();
  await tab.saveAndReload();
  const config = await b.config();
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'theirs'), undefined);
});

test("another tab's ship can be deleted here", async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  const other = await b.edit(TALON);
  await other.edits.copyShip('theirs');
  await other.saveAndReload();
  await tab.edits.open('config/ships/theirs.json');
  await tab.edits.restoreDefault();
  await tab.saveAndReload();
  const config = await b.config();
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'theirs'), undefined);
});

test('a first load that fails still lists the files to pick from', async () => {
  const b = new Browser(), PATH = 'config/game.json';
  b.server[PATH] = busy(PATH);
  const tab = await b.edit();
  assert.match(tab.said, /game\.json \(503\)/);
  assert.ok(tab.files.some((f) => f.path === PATH));
  b.server = {};
  await tab.edits.select(PATH);
  assert.equal(tab.edits.shown, PATH);
  assert.match(tab.text, /"arena"/);
});

test('a file that fails to load once is not taken for a ship of your own', async () => {
  const b = new Browser(), tab = await b.edit(TALON), before = tab.text;
  b.server[WEDGE] = busy(WEDGE);
  const picked = tab.edits.select(WEDGE);
  assert.ok(tab.edits.loading);
  await picked;
  assert.match(tab.said, /dominion_wedge\.json \(503\).*retry/);
  assert.equal(tab.edits.current, TALON);
  assert.equal(tab.text, before);
  assert.ok(!tab.edits.loading);
  b.server = {};
  await tab.edits.select(WEDGE);
  assert.equal(tab.edits.shown, WEDGE);
  assert.match(tab.edits.defaultText, /"crew"/); // (Restore default, not Delete ship)
});

test('a broken ship list is pointed out by Copy ship and Delete ship, which change nothing', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  const mine = tab.text;
  for (const [list, says] of [['', /ship list first: it has no "ships" list/], ['{}', /ship list first: it has no "ships" list/], ['{,', /ship list first: .*JSON/]] as const) {
    await tab.edits.select(SHIP_LIST);
    tab.edits.edit(list);
    await tab.edits.select('config/ships/mine.json');
    assert.equal(await tab.edits.copyShip('another'), false);
    assert.match(tab.said, says);
    tab.edits.status('');
    await tab.edits.restoreDefault();
    assert.match(tab.said, says);
    assert.equal(tab.text, mine);
    assert.ok(!tab.files.some((f) => f.path === 'config/ships/another.json'));
  }
});

test('a copied ship cannot take the place of one there is', async () => {
  const b = new Browser(), tab = await b.edit(TALON), { edits } = tab, MINE = 'config/ships/my_talon.json';
  const taken = async (id: string) => {
    edits.status('');
    assert.equal(await edits.copyShip(id), false);
    assert.equal(tab.said, `There is already a ship called "${id}".`);
  };
  await taken('bastion_carrier');
  await taken('index'); // a file there is, though it is no ship in the list
  assert.equal(edits.drafts.size, 0);

  // Nor of one copied a moment ago and not saved yet.
  assert.ok(await edits.copyShip('my_talon'));
  assert.equal(edits.shown, MINE);
  tab.crew(30);
  await edits.select(TALON);
  await taken('my_talon');

  // Nor of a saved one that has gone from the ship list. Once deleted, its id is free.
  await edits.select(SHIP_LIST);
  await tab.save();
  assert.equal(b.tweaks()?.[MINE].crew, 30);
  await edits.restoreDefault();
  await edits.select(TALON);
  await taken('my_talon');
  assert.ok(tab.files.some((f) => f.path === MINE && f.unlisted), 'still there to pick');
  await edits.select(MINE);
  assert.match(tab.text, /"crew": 30/);
  await edits.restoreDefault();
  await edits.select(TALON);
  assert.ok(await edits.copyShip('my_talon'));

  // Nor of one another tab has saved since the editor opened.
  b.put({ 'config/ships/theirs.json': { id: 'theirs' } });
  await taken('theirs');
});

test('Copy ship and the field help go by the text that is shown, also when what was saved could not be applied', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.mayReload = false;
  tab.edits.apply = async () => { throw new Error('No answer.'); };
  tab.change('{', '{\n  "note": "a line more, so that every field moves down",');
  tab.crew(30);
  await tab.save(); // (which asks about the note)
  await tab.save(tab.edits.doubts);
  assert.equal(tab.said, 'No answer.');
  assert.equal(b.tweaks()?.[TALON].crew, 30);
  assert.equal(tab.edits.helpAt(tab.text.indexOf('"energyCost"') + 1)?.field, 'primary.energyCost');
  assert.ok(await tab.edits.copyShip('mine'));
  assert.match(tab.text, /"crew": 30/);
});

test('the editor explains the field under the cursor, in every kind of file', async () => {
  const tab = await new Browser().edit(TALON);
  const explains = (needle: string, field: string, doc: RegExp) => {
    const help = tab.edits.helpAt(tab.text.indexOf(needle) + 1);
    assert.equal(help?.field, field);
    assert.match(help!.doc, doc);
  };
  explains('"energyCost"', 'primary.energyCost', /Energy each use takes/);
  await tab.edits.select(TEAMS);
  explains('"defaultBudget"', 'defaultBudget', /The budget each player starts with/);
  await tab.edits.select('config/game.json');
  explains('"gravitySoftening"', 'physics.gravitySoftening', /Softens gravity/);
  tab.change('{', '{,'); // half-typed
  explains('"gravitySoftening"', 'physics.gravitySoftening', /Softens gravity/);
});
