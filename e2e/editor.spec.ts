// The Tweak config editor: editing, saving, highlighting, restoring, export/import and recovery.
import { test, expect, openGame, waitForGame, savedTweaks } from './fixtures.ts';
import { readFile } from 'node:fs/promises';
import { CONFIG_VERSION } from '../src/migrations.ts';
import type { Page } from '@playwright/test';

const TALON = 'config/ships/talon_interceptor.json';

// Each Save & reload starts the game again (planet textures, ship models), which takes
// several seconds on CI's software GL with two workers; some tests here reload three times.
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
  await expect(page.locator('#tweaks .status')).toHaveText(/not valid JSON/);

  await selectFile(page, TALON);
  await setEditorText(page, (await editorText(page)).replace(/"type": "projectile"/, '"type": "bogus"'));
  await setEditorText(page, (await editorText(page)));
  await selectFile(page, 'config/game.json');
  await setEditorText(page, text);
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/couldn't load this config.*unknown ability type "bogus"/);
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

test('a tweak that breaks startup offers a way out', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { primary: { type: 'bogus' } } }, wait: false });
  await expect(page.locator('#fatal')).toBeVisible();
  await expect(page.locator('#fatal pre')).toHaveText(/unknown ability type "bogus"/);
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

test('typing in the editor does not drive the menu, and Esc closes it', async ({ page }) => {
  await openGame(page);
  const before = await page.evaluate(() => window.kirbyMelee.picks[0].ship);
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
  await expect(page.locator('#tweaks .status')).toHaveText(/score: must be a number/);
  const badColor = { ...bad, files: { 'config/game.json': { render: { playerColors: ['red;}</style><script>', '#fff'] } } } };
  await page.setInputFiles('#tweaks .import-file', { name: 'evil.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(badColor)) });
  await expect(page.locator('#tweaks .status')).toHaveText(/not a color/);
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
  await expect(page.locator('#fatal pre')).toHaveText(/crew: must be a number/);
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
