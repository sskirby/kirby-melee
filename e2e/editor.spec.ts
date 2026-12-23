// The Tweak config editor: editing, saving, highlighting, restoring, export/import and recovery.
import { test, expect, openGame, noBlur, waitForGame, savedTweaks, TWEAKS_KEY } from './fixtures.ts';
import { readFile } from 'node:fs/promises';
import { CONFIG_VERSION } from '../src/migrations.ts';
import type { Page } from '@playwright/test';

const TALON = 'config/ships/talon_interceptor.json';

// Each Save & reload starts the game again (planet textures, ship models), which takes
// several seconds on CI's software GL; some tests here reload three times.
test.setTimeout(150_000);

async function openEditor(page: Page, path?: string) {
  await page.click('#btn-tweaks');
  await expect(page.locator('#tweaks')).toBeVisible();
  if (path) await selectFile(page, path);
}

async function selectFile(page: Page, path: string) {
  await page.locator(`#tweaks .files button[title^="${path}"]`).click();
  await expect(page.locator('#tweaks .path')).toHaveText(path);
}

const editorText = (page: Page) => page.locator('#tweaks textarea').inputValue();
/** Put this text in the editor. (Set at once, as fill() types it in: Chromium takes 15 s over the longest file.) */
const setEditorText = (page: Page, text: string) => page.locator('#tweaks textarea').evaluate((t, text) => {
  (t as HTMLTextAreaElement).value = text;
  t.dispatchEvent(new Event('input', { bubbles: true }));
}, text);
async function copyShip(page: Page, id: string) {
  await page.fill('#tweaks .new-id', id);
  await page.click('#tweaks .btn-copy');
  await expect(page.locator('#tweaks .path')).toHaveText(`config/ships/${id}.json`);
}
const shipCfg = (page: Page, id: string) => page.evaluate((i) => window.kirbyMelee.shipById(i), id);

async function saveAndReload(page: Page) {
  await Promise.all([page.waitForEvent('load'), page.click('#tweaks .btn-save')]);
  await waitForGame(page);
}

test('a saved edit changes the game, survives a reload and is highlighted', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await setEditorText(page, (await editorText(page)).replace(/"crew": \d+/, '"crew": 77'));
  // Unsaved: blue in the gutter and on the ruler, pencil on the file.
  await expect(page.locator('#tweaks .gutter .lines div.unsaved')).toHaveCount(1);
  await expect(page.locator('#tweaks .ruler .marks .unsaved')).toHaveCount(1);
  await expect(page.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toBeVisible();

  await saveAndReload(page);
  expect((await shipCfg(page, 'talon_interceptor'))?.crew).toBe(77);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 77 } });
  await expect(page.locator('#tweaks-note')).toHaveText(/Playing with your config tweaks \(1 file\)/);

  // Saved: yellow, with a count on the file and the default on hover.
  await openEditor(page, TALON);
  await expect(page.locator(`#tweaks .files button.tweaked[title^="${TALON}"] .count`)).toHaveText('1');
  const line = page.locator('#tweaks .gutter .lines div.tweak');
  await expect(line).toHaveCount(1);
  await expect(page.locator('#tweaks .ruler .marks .tweak')).toHaveCount(1);
  await line.hover();
  await expect(page.locator('#tweaks .tip')).toContainText('"crew": 12');
});

test('invalid JSON and configs the game cannot load are refused', async ({ page }) => {
  await openGame(page);
  await openEditor(page, 'config/game.json');
  const text = await editorText(page);
  await setEditorText(page, text.replace('"width": 4800', '"width": 4800,,'));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks').getByRole('status'), 'read out by a screen reader').toHaveText(/not valid JSON/);

  await selectFile(page, TALON);
  await setEditorText(page, (await editorText(page)).replace(/"type": "projectile"/, '"type": "bogus"'));
  await setEditorText(page, (await editorText(page)));
  await selectFile(page, 'config/game.json');
  await setEditorText(page, text);
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/couldn't load this config.*primary\.type must be "projectile", .*, not "bogus"/);
  expect(await savedTweaks(page)).toBeNull();
});

test('one change can be put back without touching the others', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30, thrust: 999 } } });
  await openEditor(page, TALON);
  const crewLine = page.locator('#tweaks .gutter .lines div.tweak', { has: page.locator('.undo') }).filter({ hasText: /./ });
  await expect(crewLine).toHaveCount(2);
  const first = crewLine.first();
  await first.hover();
  await first.locator('.undo').click();
  expect(await editorText(page)).toMatch(/"crew": 12,/);
  expect(await editorText(page)).toMatch(/"thrust": 999,/);
  // Undo brings it back.
  await page.keyboard.press('ControlOrMeta+z');
  expect(await editorText(page)).toMatch(/"crew": 30,/);
  await first.hover();
  await first.locator('.undo').click();
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { thrust: 999 } });
});

test('restore default and reset all', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 }, 'config/game.json': { arena: { width: 3000 } } } });
  await openEditor(page, TALON);
  await page.click('#tweaks .btn-default');
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ 'config/game.json': { arena: { width: 3000 } } });

  await openEditor(page);
  await page.click('#tweaks .btn-reset');
  await expect(page.locator('#tweaks .btn-reset')).toHaveText(/Click again/);
  await Promise.all([page.waitForEvent('load'), page.click('#tweaks .btn-reset')]);
  await waitForGame(page);
  expect(await savedTweaks(page)).toBeNull();
  expect(await page.evaluate(() => window.kirbyMelee.config.game.arena.width)).toBe(4800);
});

test('copy a ship into a new one that can be picked', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await page.fill('#tweaks .new-id', 'my_talon');
  await page.click('#tweaks .btn-copy');
  await expect(page.locator('#tweaks .path')).toHaveText('config/ships/my_talon.json');
  await saveAndReload(page);
  expect((await shipCfg(page, 'my_talon'))?.name).toBe('Talon Interceptor II');
  await expect(page.locator('#players .ships li[data-id="my_talon"]').first()).toBeVisible();
  // The new ship can be removed again.
  await openEditor(page, 'config/ships/my_talon.json');
  await expect(page.locator('#tweaks .btn-default')).toHaveText('Delete ship');
  await page.click('#tweaks .btn-default');
  await saveAndReload(page);
  expect(await shipCfg(page, 'my_talon')).toBeUndefined();
});

test('the ruler jumps to a change far down the file', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/sound.json': { masterVolume: 0.3 } } });
  await openEditor(page, 'config/sound.json');
  const lines = (await editorText(page)).split('\n');
  const far = lines.length - 20;
  lines[far] += ' ';
  await setEditorText(page, lines.join('\n'));
  await page.evaluate(() => { const t = document.querySelector('#tweaks textarea')!; t.scrollTop = 0; t.dispatchEvent(new Event('scroll')); });
  await page.locator('#tweaks .ruler .marks .unsaved').last().click({ force: true });
  const top = await page.locator('#tweaks textarea').evaluate((t) => t.scrollTop);
  expect(top).toBeGreaterThan(1000);
  // The gutter follows the text.
  await expect(page.locator(`#tweaks .gutter .lines div:nth-child(${far + 1})`)).toBeInViewport();
});

test('export, then import into a fresh browser', async ({ page, browser }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 55 } } });
  await openEditor(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#tweaks .btn-export')]);
  const exported = await readFile(await download.path(), 'utf8');
  expect(JSON.parse(exported)).toMatchObject({ format: 'kirby-melee-tweaks', configVersion: CONFIG_VERSION, files: { [TALON]: { crew: 55 } } });

  const ctx = await browser.newContext();
  await noBlur(ctx);
  const other = await ctx.newPage();
  await openGame(other);
  await other.click('#btn-tweaks');
  await Promise.all([
    other.waitForEvent('load'),
    other.setInputFiles('#tweaks .import-file', { name: 'tweaks.json', mimeType: 'application/json', buffer: Buffer.from(exported) }),
  ]);
  await waitForGame(other);
  expect((await shipCfg(other, 'talon_interceptor'))?.crew).toBe(55);
  await ctx.close();
});

/** Hold back the config files this page asks for from now on, until the returned function is called. */
async function holdConfig(page: Page): Promise<() => Promise<void>> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/config/**', async (route) => { await released; await route.continue(); });
  return async () => { release(); await page.waitForFunction(() => window.kirbyMelee?.editor.saving === false); }; // (which, unlike evaluate, outlives the page: a save can load it afresh)
}
const withCrew = (text: string, crew: number) => text.replace(/"crew": \d+/, `"crew": ${crew}`);
const withMass = (text: string, mass: number) => text.replace(/"mass": [\d.]+/, `"mass": ${mass}`);
const tweaksFile = (files: object, configVersion = CONFIG_VERSION) => ({ name: 'tweaks.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion, files })) });

test('two saves in quick succession are both kept', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const release = await holdConfig(page);
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.locator('#tweaks textarea').press('Control+s');
  await setEditorText(page, withMass(await editorText(page), 9.5));
  await page.locator('#tweaks textarea').press('Control+s');
  await Promise.all([page.waitForEvent('load'), release()]); // the last one loads the page afresh
  await waitForGame(page);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30, mass: 9.5 } });
  expect((await shipCfg(page, 'talon_interceptor'))?.mass).toBe(9.5);
});

test('an import while a save is loading replaces it, but not what was typed after', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const release = await holdConfig(page);
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.locator('#tweaks textarea').press('Control+s');
  await page.setInputFiles('#tweaks .import-file', tweaksFile({ [TALON]: { crew: 31 } }));
  const typed = withMass(await editorText(page), 9.5);
  await setEditorText(page, typed);
  await release();
  await expect(page.locator('#tweaks .status')).toHaveText(/Imported/);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 31 } });
  expect(await editorText(page)).toBe(typed);
});

test('an import and a reset both drop the edits made before them', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await page.evaluate(() => { window.kirbyMelee.editor.mayReload = () => false; }); // stay on the page, to look at what is left
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.setInputFiles('#tweaks .import-file', tweaksFile({ [TALON]: { crew: 31 } }));
  await expect(page.locator('#tweaks .status')).toHaveText(/Imported/);
  expect(await editorText(page)).toContain('"crew": 31');
  await setEditorText(page, withCrew(await editorText(page), 32));
  await page.click('#tweaks .btn-reset');
  await page.click('#tweaks .btn-reset');
  await expect(page.locator('#tweaks .status')).toHaveText(/All tweaks removed/);
  expect(await editorText(page)).toContain('"crew": 12');
  await expect(page.locator('#tweaks .files button.draft')).toHaveCount(0);
});

test('edits typed while a save is loading are not lost to a reload, and a reset works at once', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const release = await holdConfig(page);
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.locator('#tweaks textarea').press('Control+s');
  const typed = withMass(await editorText(page), 9.5);
  await setEditorText(page, typed);
  await release();
  await expect(page.locator('#tweaks .status')).toHaveText(/Saved\. They apply from the next match/);
  expect(await editorText(page)).toBe(typed);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30 } });

  await holdConfig(page);
  await page.locator('#tweaks textarea').press('Control+s');
  await page.click('#tweaks .btn-reset');
  await page.click('#tweaks .btn-reset');
  expect(await savedTweaks(page)).toBeNull(); // though the save before it never gets an answer
});

test('saving again before the page has reloaded adds to what was just saved', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await page.evaluate(() => { window.kirbyMelee.editor.reload = () => {}; }); // a page that is slow to come
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/Reloading/);
  await selectFile(page, 'config/teams.json');
  await setEditorText(page, (await editorText(page)).replace(/"defaultBudget": \d+/, '"defaultBudget": 41'));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/Reloading/);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30 }, 'config/teams.json': { defaultBudget: 41 } });
});

test('a save the browser has no room for says so, and the next one still works', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await page.evaluate(() => {
    const { store } = window.kirbyMelee.editor;
    store.save = () => { delete (store as Partial<typeof store>).save; throw new Error('The quota has been exceeded.'); };
  });
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/quota/);
  await saveAndReload(page);
  expect((await shipCfg(page, 'talon_interceptor'))?.crew).toBe(30);
});

test('a tweak that breaks startup offers a way out', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { primary: { type: 'bogus' } } }, wait: false });
  await expect(page.locator('#fatal')).toBeVisible();
  await expect(page.locator('#fatal pre')).toHaveText(/primary\.type must be .*, not "bogus"/);
  await Promise.all([page.waitForEvent('load'), page.click('#btn-fatal-notweaks')]);
  await waitForGame(page);
  expect(page.url()).toContain('notweaks');
  await expect(page.locator('#tweaks-note')).toHaveText(/off for this visit/);

  await page.goto('/');
  await expect(page.locator('#fatal')).toBeVisible();
  await Promise.all([page.waitForEvent('load'), page.click('#btn-fatal-reset')]);
  await waitForGame(page);
  expect(await savedTweaks(page)).toBeNull();
});

for (const section of ['match', 'arena', 'centralBody', 'render']) {
  test(`saved tweaks with a number for the ${section} section offer a way out`, async ({ page }) => {
    await openGame(page, { tweaks: { 'config/game.json': { [section]: 5 } }, wait: false });
    await expect(page.locator('#fatal pre')).toHaveText(`config/game.json: ${section} must be an object, not 5`);
    await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
  });
}

test('saving or importing a config with a section that is none is refused', async ({ page }) => {
  await openGame(page);
  await openEditor(page, 'config/game.json');
  await page.setInputFiles('#tweaks .import-file', tweaksFile({ 'config/game.json': { render: 5 } }));
  await expect(page.locator('#tweaks .status')).toHaveText(/render must be an object, not 5/);
  const game = JSON.parse(await editorText(page));
  game.match = [];
  await setEditorText(page, JSON.stringify(game));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/match must be an object, not a list of 0/);
  expect(await savedTweaks(page)).toBeNull();
});

test('saving numbers too big to fight with is refused', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await setEditorText(page, JSON.stringify({ ...JSON.parse(await editorText(page)), radius: 1e308 }));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/radius is too big a number for the game/);
  expect(await savedTweaks(page)).toBeNull();
});

test('a misspelt setting is asked about on save, pointed out on import, and does not stop the game', async ({ page }) => {
  const misspelt = { [TALON]: { thurst: 300 } }, says = /talon_interceptor\.json: thurst is not a setting the game knows \(did you mean "thrust"\?\)/;
  await openGame(page);
  await openEditor(page, TALON);
  await setEditorText(page, JSON.stringify({ ...JSON.parse(await editorText(page)), ...misspelt[TALON] }));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(says);
  expect(await savedTweaks(page)).toBeNull();
  // A friend's tweaks can't be edited before they are in, so those are let in.
  await page.setInputFiles('#tweaks .import-file', tweaksFile(misspelt));
  await expect(page.locator('#tweaks .status')).toHaveText(/^Imported\. /);
  await expect(page.locator('#tweaks .status')).toHaveText(says);
  await page.goto('/');
  await waitForGame(page);
  await expect(page.locator('#toast')).toHaveText(says);
  // It doesn't get in the way of saving another file.
  await openEditor(page, 'config/teams.json');
  await setEditorText(page, (await editorText(page)).replace('"budgetStep": 5', '"budgetStep": 10'));
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ ...misspelt, 'config/teams.json': { budgetStep: 10 } });
});

test('mistakes the game can live with are saved only when the player says so', async ({ page }) => {
  const CONTROLS = 'config/controls.json', status = page.locator('#tweaks .status'), anyway = page.locator('#tweaks .btn-anyway');
  await openGame(page);
  await openEditor(page, CONTROLS);
  await expect(anyway).toBeHidden();
  const text = await editorText(page), wrong = text.replace('"Escape"', '"Esc"');
  await setEditorText(page, wrong);
  await page.click('#tweaks .btn-save');
  await expect(status).toHaveText(/pause is "Esc", which is not the name of a key \(did you mean "Escape"\?\)/);
  await expect(anyway).toBeVisible();
  // Another edit takes the offer back, as it was made for the text as it was.
  await setEditorText(page, wrong.replace('"KeyM"', '"KeyT"'));
  await expect(anyway).toBeHidden();
  await page.click('#tweaks .btn-save');
  await expect(status).toHaveText(/pause is "Esc"[^]*mode is "KeyT", the same key as mute/);
  expect(await savedTweaks(page)).toBeNull();
  // One more mistake, made while the offer stands without the box saying so, is not covered by it.
  await page.evaluate(([path, text]) => { window.kirbyMelee.editor.drafts.set(path, text); }, [CONTROLS, wrong.replace('"KeyM"', '"KeyT"').replace('"KeyW"', '"KeyA"')]);
  await anyway.click();
  await expect(status).toHaveText(/players\[0\]\.left is "KeyA", the same key as players\[0\]\.thrust/);
  await expect(status).not.toHaveText(/Esc/);
  expect(await savedTweaks(page)).toBeNull();
  // Accepting that too saves both, and where the page doesn't reload the keys still work.
  await page.evaluate(() => { window.kirbyMelee.editor.mayReload = () => false; });
  await anyway.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText(/^Saved\./);
  await expect(page.locator('#tweaks .btn-save')).toBeFocused();
  await page.evaluate(() => { window.kirbyMelee.editor.mayReload = () => true; });
  await setEditorText(page, wrong);
  await page.click('#tweaks .btn-save');
  await Promise.all([page.waitForEvent('load'), anyway.click()]);
  await waitForGame(page);
  expect(await savedTweaks(page)).toEqual({ [CONTROLS]: { pause: 'Esc' } });
});

test("a mistake in a mod's own file is not put down to the player's tweaks", async ({ page }) => {
  await page.route(`**/${TALON}`, async (route) => { const response = await route.fetch(); await route.fulfill({ response, json: { ...(await response.json()), modField: 1 } }); });
  const warned = page.waitForEvent('console', (m) => m.type() === 'warning' && m.text().includes('modField'));
  await openGame(page, { tweaks: { 'config/teams.json': { budgetStep: 10 } } });
  await warned; // for whoever made the mod
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#toast')).toHaveCount(0);
  await openEditor(page, TALON);
  await setEditorText(page, withCrew(await editorText(page), 30));
  await saveAndReload(page);
  expect((await shipCfg(page, 'talon_interceptor'))?.crew).toBe(30);
});

test('an error after the menu is up offers a way out in its place, which the keyboard can press', async ({ page }) => {
  // boot() waits for a frame with the menu showing, then starts the game: make that throw, the first time the page loads.
  await page.addInitScript(() => {
    if (location.search.includes('notweaks')) return;
    window.requestAnimationFrame = () => { throw new Error('startup test error'); };
  });
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText('startup test error');
  await expect(page.locator('#menu')).toHaveCount(0);
  // The menu's game hears of a touch and would draw itself again, but its UI is gone. (An error here fails the test.)
  await page.locator('#fatal').dispatchEvent('pointerdown', { pointerType: 'touch' });
  await expect(page.locator('#fatal')).toBeVisible();
  await page.locator('#btn-fatal-notweaks').focus();
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  await waitForGame(page);
  expect(page.url()).toContain('notweaks');
});

test.describe('an error in a frame', () => {
  test.use({ allowedErrors: /first frame test error/ });

  test('says the game stopped and offers a way out', async ({ page }) => {
    // Not with openGame, which stops the loop before its first frame.
    await page.addInitScript(([key, tweaks]) => localStorage.setItem(key, tweaks), [TWEAKS_KEY, tweaksFile({ 'config/game.json': { render: { starCount: 100 } } }).buffer.toString()] as const);
    await page.addInitScript(() => { WebGL2RenderingContext.prototype.clear = () => { throw new Error('first frame test error'); }; });
    await page.goto('/');
    await expect(page.locator('#fatal')).toContainText('The game stopped', { timeout: 30_000 });
    await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
  });
});

test.describe('an error in a later frame', () => {
  test.use({ allowedErrors: /later test error/ });

  /** Let the loop run, without drawing, into a step that throws. */
  const breakLoop = (page: Page) => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.world!.step = () => { throw new Error('later test error'); };
    k.setManual(false);
  });

  test('waits for the config editor to close, whose keys still work', async ({ page }) => {
    await openGame(page);
    await openEditor(page, TALON);
    await breakLoop(page);
    await page.waitForFunction(() => window.kirbyMelee.stoppedBehindEditor); // (after several frames)
    await expect(page.locator('#fatal')).toHaveCount(0);
    await page.locator('#tweaks textarea').press('Escape');
    await expect(page.locator('#tweaks')).toBeHidden();
    await expect(page.locator('#fatal')).toContainText('later test error');
  });

  test("does not blame a guest's own tweaks while it plays with the host's", async ({ page }) => {
    await openGame(page, { tweaks: { [TALON]: { crew: 30 } } });
    await page.evaluate(() => { const k = window.kirbyMelee; k.useGameConfig({ ...k.ownConfig, game: structuredClone(k.ownConfig.game) }); k.startDemo(); });
    await breakLoop(page);
    await expect(page.locator('#fatal')).toContainText('later test error');
    await expect(page.locator('#fatal button')).toHaveText(['Reload']);
  });
});

test('a config with only one render quality draws with that one', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { render: { quality: { high: null } } } } });
  expect(await page.evaluate(() => window.kirbyMelee.renderer.gl.getPixelRatio())).toBe(1);
});

test('an error in drawing the menu shows the way out, not a blank page', async ({ page }) => {
  // The menu names Player 1's keys with String.replace: make that throw. React keeps such errors to itself unless told otherwise.
  await page.addInitScript(() => {
    const replace = String.prototype.replace;
    String.prototype.replace = function (this: string, ...args: Parameters<typeof replace>) {
      if (String(this) === 'KeyW') throw new Error('drawing test error');
      return replace.apply(this, args);
    } as typeof replace;
  });
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText('drawing test error');
  await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
});

test('a message says what an update of old saved tweaks had to drop', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { primary: { cooldown: 3 }, thurst: 3 } } }); // (saved as version 1)
  await expect(page.locator('#toast')).toContainText(/cooldown/i);
  await expect(page.locator('#toast')).toContainText('thurst is not a setting'); // what is wrong with the rest is said too
});

test('a browser without WebGL is told so, and its tweaks are not blamed', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : getContext.call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/can't show 3D graphics.*hardware acceleration.*another browser/);
  await expect(page.locator('#fatal button')).toHaveText(['Reload']);
});

test('a browser that blocks saved data still starts the game, and saving tweaks says why it cannot', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('Access is denied for this document.', 'SecurityError'); } });
  });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await openEditor(page, TALON);
  const edited = withCrew(await editorText(page), 30);
  await setEditorText(page, edited);
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/block saved data/);
  expect(await editorText(page)).toBe(edited);
  await expect(page.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toBeVisible(); // still there to save
});

test('a save keeps what another tab saved since the editor opened', async ({ page, context }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const other = await context.newPage();
  await openGame(other);
  await openEditor(other, 'config/teams.json');
  await setEditorText(other, (await editorText(other)).replace(/"defaultBudget": \d+/, '"defaultBudget": 41'));
  await saveAndReload(other);

  await setEditorText(page, withCrew(await editorText(page), 30));
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30 }, 'config/teams.json': { defaultBudget: 41 } });
});

test('a ship the game gets later shows up for a player who copied one', async ({ page }) => {
  const LIST = 'config/ships/index.json', later = 'zealot_lantern';
  await page.route(`**/${LIST}`, async (route) => {
    const { ships } = await (await route.fetch()).json();
    await route.fulfill({ json: { ships: ships.filter((id: string) => id !== later) } });
  });
  await openGame(page);
  await openEditor(page, TALON);
  await copyShip(page, 'mine');
  await saveAndReload(page);
  expect((await savedTweaks(page))?.[LIST]).toEqual({ ships: { added: ['mine'] } });
  expect(await shipCfg(page, later)).toBeUndefined();
  await page.unroute(`**/${LIST}`);
  await page.reload();
  await waitForGame(page);
  expect((await shipCfg(page, later))?.id).toBe(later);
  expect((await shipCfg(page, 'mine'))?.name).toBe('Talon Interceptor II');
  // In the editor it is a list like any other.
  await openEditor(page, LIST);
  expect(JSON.parse(await editorText(page)).ships.slice(-2)).toEqual([later, 'mine']);
});

test('a setting the game needs comes back when it is deleted, and one it can do without stays out', async ({ page }) => {
  await openGame(page);
  await openEditor(page, 'config/game.json');
  const { render: { starCount }, ...game } = JSON.parse(await editorText(page));
  await setEditorText(page, JSON.stringify({ ...game, centralBody: { ...game.centralBody, solarFlares: undefined }, render: {} }));
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ 'config/game.json': { centralBody: { solarFlares: null } } });
  const now = await page.evaluate(() => window.kirbyMelee.config.game);
  expect(now.render.starCount).toBe(starCount);
  expect(now.centralBody.solarFlares).toBeUndefined();
});

test('a mod can leave out files and settings it does not change', async ({ page }) => {
  await page.route('**/config/net.json', (route) => route.fulfill({ status: 404 }));
  await page.route('**/config/teams.json', (route) => route.fulfill({ json: { defaultBudget: 60 } }));
  await openGame(page);
  const { net, teams } = await page.evaluate(() => window.kirbyMelee.config);
  expect(net).toEqual(JSON.parse(await readFile('config/net.json', 'utf8')));
  expect(teams).toEqual({ ...JSON.parse(await readFile('config/teams.json', 'utf8')), defaultBudget: 60 });
});

test('ships added in two tabs are both kept in the ship list', async ({ page, context }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const other = await context.newPage();
  await openGame(other);
  await openEditor(other, TALON);
  await copyShip(page, 'mine'); // one tab's list is drafted before the other saves, and then saved after
  await copyShip(other, 'theirs');
  await saveAndReload(other);
  await saveAndReload(page);
  expect((await shipCfg(page, 'theirs'))?.name).toBe('Talon Interceptor II');
  expect((await shipCfg(page, 'mine'))?.name).toBe('Talon Interceptor II');
});

test('a ship deleted while its save is under way stays deleted', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await copyShip(page, 'mine');
  await page.evaluate(() => { window.kirbyMelee.editor.mayReload = () => false; });
  const release = await holdConfig(page);
  await page.click('#tweaks .btn-save');
  await page.click('#tweaks .btn-default'); // Delete ship
  await release();
  await expect(page.locator('#tweaks .status')).toHaveText(/Saved/);
  await page.click('#tweaks .btn-save');
  await expect.poll(() => savedTweaks(page)).toBeNull(); // nothing left that differs from the game
});

test("a ship another tab added and took away again doesn't stop this one saving", async ({ page, context }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await copyShip(page, 'mine');
  const other = await context.newPage();
  await openGame(other);
  await openEditor(other, TALON);
  await copyShip(other, 'theirs');
  await saveAndReload(other);
  await page.click('#tweaks .btn-close'); // the editor reads what is saved again as it opens
  await openEditor(page);
  await openEditor(other, 'config/ships/theirs.json');
  await other.click('#tweaks .btn-default');
  await saveAndReload(other);
  await saveAndReload(page);
  expect((await shipCfg(page, 'mine'))?.name).toBe('Talon Interceptor II');
  expect(await shipCfg(page, 'theirs')).toBeUndefined();
});

test("another tab's ship can be deleted here", async ({ page, context }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await copyShip(page, 'mine');
  const other = await context.newPage();
  await openGame(other);
  await openEditor(other, TALON);
  await copyShip(other, 'theirs');
  await saveAndReload(other);
  await page.click('#tweaks .btn-close');
  await openEditor(page, 'config/ships/theirs.json');
  await page.click('#tweaks .btn-default'); // Delete ship
  await saveAndReload(page);
  expect((await shipCfg(page, 'mine'))?.name).toBe('Talon Interceptor II');
  expect(await shipCfg(page, 'theirs')).toBeUndefined();
});

test('a first load that fails still lists the files to pick from', async ({ page }) => {
  await openGame(page);
  await page.route('**/config/game.json', (route) => route.fulfill({ status: 503 }), { times: 3 });
  await page.click('#btn-tweaks');
  await expect(page.locator('#tweaks .status')).toHaveText(/game\.json \(503\)/);
  await selectFile(page, 'config/game.json');
});

test('a file that fails to load once is not taken for a ship of your own', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const before = await editorText(page), WEDGE = 'config/ships/dominion_wedge.json';
  await page.route(`**/${WEDGE}`, (route) => route.fulfill({ status: 503 }), { times: 3 });
  const pick = page.locator(`#tweaks .files button[title^="${WEDGE}"]`);
  await pick.click();
  await expect(page.locator('#tweaks .status')).toHaveText(/dominion_wedge\.json \(503\).*retry/);
  await expect(page.locator('#tweaks .path')).toHaveText(TALON);
  expect(await editorText(page)).toBe(before);
  await pick.click();
  await expect(page.locator('#tweaks .path')).toHaveText(WEDGE);
  await expect(page.locator('#tweaks .btn-default')).toHaveText('Restore default');
  expect(await editorText(page)).toContain('"crew"');
});

test('Tab and the restore arrow do nothing while a file loads', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } } });
  await openEditor(page, TALON);
  const before = await editorText(page);
  const release = await holdConfig(page);
  await page.locator('#tweaks .files button[title^="config/ships/dominion_wedge.json"]').click();
  await page.locator('#tweaks textarea').press('Tab');
  await page.locator('#tweaks .gutter .undo').first().dispatchEvent('click');
  expect(await editorText(page)).toBe(before);
  await release();
  await expect(page.locator('#tweaks .path')).toHaveText('config/ships/dominion_wedge.json');
  await expect(page.locator('#tweaks .files button.draft')).toHaveCount(0);
});

test('a broken ship list is pointed out by Copy ship and Delete ship, which change nothing', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await copyShip(page, 'mine');
  const mine = await editorText(page);
  for (const [list, says] of [['', /ship list first: it has no "ships" list/], ['{}', /ship list first: it has no "ships" list/], ['{,', /ship list first: .*JSON/]] as const) {
    await selectFile(page, 'config/ships/index.json');
    await setEditorText(page, list);
    await selectFile(page, 'config/ships/mine.json');
    await page.fill('#tweaks .new-id', 'another');
    await page.click('#tweaks .btn-copy');
    await expect(page.locator('#tweaks .status')).toHaveText(says);
    await page.click('#tweaks .btn-default');
    await expect(page.locator('#tweaks .status')).toHaveText(says);
    expect(await editorText(page)).toBe(mine);
    await expect(page.locator('#tweaks .files button[title^="config/ships/another.json"]')).toHaveCount(0);
  }
});

test('a save starts again from what another tab saved while it was being checked', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await page.evaluate(() => { window.kirbyMelee.editor.reload = () => {}; });
  const release = await holdConfig(page);
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.click('#tweaks .btn-save');
  await page.evaluate(([key, tweaks]) => localStorage.setItem(key, tweaks), [TWEAKS_KEY, tweaksFile({ 'config/teams.json': { defaultBudget: 41 } }).buffer.toString()] as const);
  await release();
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30 }, 'config/teams.json': { defaultBudget: 41 } });

  // Nor does it write over tweaks a newer version of the game has saved, and it says so though the editor has closed.
  const releaseAgain = await holdConfig(page);
  await setEditorText(page, withCrew(await editorText(page), 31));
  await page.click('#tweaks .btn-save');
  const newer = JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: CONFIG_VERSION + 1, files: { 'config/game.json': {} } });
  await page.evaluate(([key, tweaks]) => localStorage.setItem(key, tweaks), [TWEAKS_KEY, newer] as const);
  await page.click('#tweaks .btn-close');
  await releaseAgain();
  await expect(page.locator('#toast')).toContainText('newer version of the game');
  expect(await page.evaluate((key) => localStorage.getItem(key), TWEAKS_KEY)).toBe(newer);
});

test('tweaks from a newer version of the game are neither saved over nor imported', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 20 } } });
  const newer = tweaksFile({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1);
  const stored = () => page.evaluate((key) => localStorage.getItem(key), TWEAKS_KEY);
  await openEditor(page, TALON);
  await page.setInputFiles('#tweaks .import-file', newer);
  await expect(page.locator('#tweaks .status')).toHaveText(/made for a newer version/);
  expect(await savedTweaks(page), 'the ones there are still saved').toEqual({ [TALON]: { crew: 20 } });

  await page.evaluate(([key, tweaks]) => localStorage.setItem(key, tweaks), [TWEAKS_KEY, newer.buffer.toString()] as const);
  await setEditorText(page, withCrew(await editorText(page), 30));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/come from a newer version of the game, and this would overwrite them/);
  expect(await editorText(page)).toContain('"crew": 30');
  await page.evaluate(() => window.kirbyMelee.editor.status('')); // so that the import's own answer is waited for
  await page.setInputFiles('#tweaks .import-file', tweaksFile({ 'config/teams.json': { budgetStep: 10 } }));
  await expect(page.locator('#tweaks .status')).toHaveText(/this would overwrite them/);
  await page.click('#tweaks .btn-export');
  await expect(page.locator('#tweaks .status')).toHaveText(/only that version can export them/);
  expect(await stored()).toBe(newer.buffer.toString());
});

test('Ctrl+S saves, but not a null, which would be read as a removed field', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const text = await editorText(page), box = page.locator('#tweaks textarea');
  await setEditorText(page, text.replace(/"crew": \d+/, '"crew": null'));
  await box.press('Control+s');
  await expect(page.locator('#tweaks .status')).toHaveText(/null values can't be saved \(at crew\)/);
  expect(await savedTweaks(page)).toBeNull();
  await setEditorText(page, withCrew(text, 30));
  // The keys still work after picking another file, which draws the list again.
  await selectFile(page, 'config/teams.json');
  await expect(page.locator('#tweaks .files button.sel')).toBeFocused();
  const browserSaves = await page.evaluate(() => {
    window.kirbyMelee.editor.reload = () => {};
    const e = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    return document.activeElement!.dispatchEvent(e);
  });
  expect(browserSaves, "the browser's own Save dialog").toBe(false);
  await expect.poll(() => savedTweaks(page)).toEqual({ [TALON]: { crew: 30 } });
});

test('a copied ship cannot take the place of one there is', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const copyAs = async (id: string) => { await page.fill('#tweaks .new-id', id); await page.click('#tweaks .btn-copy'); };
  const drafts = () => page.evaluate(() => [...window.kirbyMelee.editor.drafts.keys()]);
  await copyAs('bastion_carrier');
  await expect(page.locator('#tweaks .status')).toHaveText('There is already a ship called "bastion_carrier".');
  await copyAs('index'); // a file there is, though it is no ship in the list
  await expect(page.locator('#tweaks .status')).toHaveText('There is already a ship called "index".');
  expect(await drafts()).toEqual([]);

  // Nor of one copied a moment ago and not saved yet.
  await copyAs('my_talon');
  await expect(page.locator('#tweaks .path')).toHaveText('config/ships/my_talon.json');
  await setEditorText(page, withCrew(await editorText(page), 30));
  await selectFile(page, TALON);
  await copyAs('my_talon');
  await expect(page.locator('#tweaks .status')).toHaveText('There is already a ship called "my_talon".');

  // Nor of a saved one that has gone from the ship list. Once deleted, its id is free.
  await selectFile(page, 'config/ships/index.json');
  await page.evaluate(() => { window.kirbyMelee.editor.reload = () => {}; });
  await page.click('#tweaks .btn-save');
  await expect.poll(() => savedTweaks(page)).toMatchObject({ 'config/ships/my_talon.json': { crew: 30 } });
  await page.click('#tweaks .btn-default');
  await selectFile(page, TALON);
  await copyAs('my_talon');
  await expect(page.locator('#tweaks .status')).toHaveText('There is already a ship called "my_talon".');
  await selectFile(page, 'config/ships/my_talon.json');
  expect(await editorText(page)).toContain('"crew": 30');
  await page.click('#tweaks .btn-default');
  await selectFile(page, TALON);
  await copyAs('my_talon');
  await expect(page.locator('#tweaks .path')).toHaveText('config/ships/my_talon.json');

  // Nor of one another tab has saved since the editor opened.
  await page.evaluate(([key, tweaks]) => localStorage.setItem(key, tweaks), [TWEAKS_KEY, tweaksFile({ 'config/ships/theirs.json': { id: 'theirs' } }).buffer.toString()] as const);
  await copyAs('theirs');
  await expect(page.locator('#tweaks .status')).toHaveText('There is already a ship called "theirs".');
});

test('importing tweaks from an older version says what they lost, before playing with the rest', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await setEditorText(page, withCrew(await editorText(page), 99)); // the import takes the place of this too
  // (Version 2 dropped roasts.minSpeed.)
  await page.setInputFiles('#tweaks .import-file', tweaksFile({ 'config/game.json': { roasts: { minSpeed: 5 } }, [TALON]: { crew: 30 } }, 1));
  await expect(page.locator('#tweaks .status')).toHaveText(/^Imported\. These were made for an older config format: .*minSpeed.*Press Save & reload to play with them\./s);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30 } });
  await saveAndReload(page);
  expect((await shipCfg(page, 'talon_interceptor'))?.crew).toBe(30);
});

test('the keyboard gets out of the text box both ways, and Tab still indents in it', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const box = page.getByRole('textbox', { name: `Text of ${TALON}` }), text = await editorText(page);
  await box.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  expect(await editorText(page)).toBe(`  ${text}`);
  // Back to the buttons before it...
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#tweaks .btn-default')).toBeFocused();
  // ...and through it to those after, leaving the text alone.
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  await page.keyboard.press('Control');
  await page.keyboard.press('Tab');
  await expect(page.locator('#tweaks .new-id')).toBeFocused();
  expect(await editorText(page)).toBe(`  ${text}`);
  // Someone who came by keyboard and moves the cursor is there to edit.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  expect(await editorText(page)).toBe(`    ${text}`);
  // So is someone who clicks in it.
  await page.keyboard.press('Shift+Tab');
  await box.click();
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
});

test('a long list of mistakes fits a short window, and leaves the text and the buttons in reach', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openGame(page);
  await openEditor(page, 'config/controls.json');
  await setEditorText(page, (await editorText(page)).replace(/"(Key|Arrow)(\w+)"/g, '"Wrong$1$2"'));
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .btn-anyway')).toBeInViewport({ ratio: 0.95 });
  const box = async (sel: string) => (await page.locator(`#tweaks ${sel}`).boundingBox())!;
  const status = await box('.status'), button = await box('.btn-anyway'), footer = await box('footer');
  expect(status.height).toBeGreaterThanOrEqual(80);
  expect(status.y + status.height).toBeLessThanOrEqual(button.y);
  expect(button.y + button.height).toBeLessThanOrEqual(footer.y);
  expect(await page.locator('#tweaks .status').evaluate((e) => getComputedStyle(e).overflowY)).toBe('auto');
  expect((await box('.code')).height).toBeGreaterThanOrEqual(100);
  // Any other message comes into view too.
  await page.locator('#tweaks .path').scrollIntoViewIfNeeded();
  await setEditorText(page, '{');
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/not valid JSON/);
  await expect(page.locator('#tweaks .status')).toBeInViewport({ ratio: 0.95 });
  // Another file starts at its top, and good news doesn't scroll it away.
  await selectFile(page, TALON);
  await page.click('#tweaks .btn-default');
  await expect(page.locator('#tweaks .status')).toHaveText(/Back to the default/);
  expect(await page.locator('#tweaks .file').evaluate((e) => e.scrollTop)).toBe(0);
});

test('a note among a player\'s keys does not take the mode key', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { players: [{ thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG', _old: 'KeyT' }, { thrust: 'ArrowUp', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' }] } } });
  expect(await page.evaluate(() => window.kirbyMelee.modeKey)).toBe('KeyT');
});

test('typing in the editor does not drive the menu, and Esc closes it', async ({ page }) => {
  await openGame(page);
  const before = await page.evaluate(() => { window.kirbyMelee.setRendering(false); return window.kirbyMelee.picks[0].ship; });
  await openEditor(page, 'config/game.json');
  await page.locator('#tweaks textarea').press('KeyS');
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  expect(await page.evaluate(() => window.kirbyMelee.picks[0].ship)).toBe(before);
  await page.locator('#tweaks textarea').press('Escape');
  await expect(page.locator('#tweaks')).toBeHidden();
  await expect(page.locator('#menu')).toBeVisible();
});

const XSS = '<img src=x onerror="window.__pwned=1">';

test('an imported file with script in it is refused, and text is shown as text', async ({ page }) => {
  await openGame(page);
  await page.click('#btn-tweaks');
  const bad = { format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files: { [TALON]: { score: XSS } } };
  await page.setInputFiles('#tweaks .import-file', { name: 'evil.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
  await expect(page.locator('#tweaks .status')).toHaveText(/score must be a number/);
  const badColor = { ...bad, files: { 'config/game.json': { render: { playerColors: ['red;}</style><script>', '#fff'] } } } };
  await page.setInputFiles('#tweaks .import-file', { name: 'evil.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(badColor)) });
  await expect(page.locator('#tweaks .status')).toHaveText(/playerColors\[0\] must be a color/);
  expect(await savedTweaks(page)).toBeNull();

  // A name with HTML in it is fine, and shows up literally.
  const named = { ...bad, files: { [TALON]: { name: XSS } } };
  await Promise.all([
    page.waitForEvent('load'),
    page.setInputFiles('#tweaks .import-file', { name: 'named.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(named)) }),
  ]);
  await waitForGame(page);
  await expect(page.locator('#players .ship-card img')).toHaveCount(0);
  await expect(page.locator('#players .ship-card .name').filter({ hasText: XSS }).first()).toBeAttached();
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('a saved tweak with script in a number field does not start the game', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: XSS } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/crew must be a number/);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('the editor explains the field under the cursor', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const box = page.locator('#tweaks textarea');
  const help = page.locator('#tweaks .help');
  const putCursorOn = async (needle: string) => {
    const text = await editorText(page);
    const i = text.indexOf(needle);
    expect(i).toBeGreaterThan(-1);
    await box.evaluate((el: HTMLTextAreaElement, at) => { el.focus(); el.setSelectionRange(at, at); el.dispatchEvent(new Event('click')); }, i + 1);
  };
  await putCursorOn('"turnRate"');
  await expect(help.locator('.field')).toHaveText('turnRate');
  await expect(help.locator('.doc')).toContainText('degrees per second');
  await putCursorOn('"energyCost"');
  await expect(help.locator('.field')).toHaveText('primary.energyCost');
  await expect(help.locator('.doc')).toContainText('Energy each use takes');
  // So does every other file, field by field.
  await selectFile(page, 'config/teams.json');
  await putCursorOn('"defaultBudget"');
  await expect(help.locator('.field')).toHaveText('defaultBudget');
  await expect(help.locator('.doc')).toContainText('The budget each player starts with');
  await selectFile(page, 'config/game.json');
  await putCursorOn('"gravitySoftening"');
  await expect(help.locator('.field')).toHaveText('physics.gravitySoftening');
  await expect(help.locator('.doc')).toContainText('Softens gravity');
});
