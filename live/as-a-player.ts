// Plays the game as a player does: the page is opened and left alone, on its own clock and drawing, with sound.
// Every other browser test stops that clock before the first frame (openGame in e2e/fixtures.ts), so what goes wrong
// only as the game starts by itself shows here alone. CI does this on each PR (e2e/as-a-player.spec.ts),
// the check of the live site after each deploy (live/site.spec.ts), and /verify on each change (tools/verify-kit.ts).
import type { Page } from '@playwright/test';

/** Seconds of the fight to play. (Drawing is slow without a GPU.) */
const FIGHT_SECONDS = 0.5;
/** How long to wait for the page to load, and for each part of the game after that. */
const WAIT = { timeout: 40_000, polling: 100 };

/** Open the game at this address in a new page, click, and fly in a fight. Throws, saying what went wrong, if anything did. */
export async function playAsAPlayer(page: Page, address: string): Promise<void> {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  /** Waits for the game to get this far. A game that stopped, or whose frames fail, won't. */
  const until = async (what: string, there: () => boolean) => {
    await page.waitForFunction(`!!document.getElementById('fatal') || window.kirbyMelee?.failedFrames > 0 || (${there})()`, null, WAIT)
      .catch(() => { problems.push(`waited in vain for ${what}`); });
    if (await page.evaluate(() => !!document.getElementById('fatal') || window.kirbyMelee?.failedFrames > 0)) problems.push(`the game failed before ${what}`);
    // (The player sees nothing without the camera, but the game itself doesn't notice.)
    const view = await page.evaluate(() => { const v = window.kirbyMelee?.renderer.view; return v && [v.x, v.y, v.h].map(String); });
    if (view?.some((n) => !Number.isFinite(Number(n)))) problems.push(`the camera is lost at ${view.join(', ')}, before ${what}`);
    if (problems.length) throw new Error(`Played as a player does, the game went wrong:\n${[...new Set(problems)].join('\n')}`);
  };

  await page.goto(address);
  await until('the menu', () => window.kirbyMelee?.played > 2);
  await page.mouse.click(5, 200); // beside everything: it only lets the browser play sound
  await until('the sound', () => window.kirbyMelee.sound.ready);
  await page.keyboard.press('Enter');
  await until('the fight', () => window.kirbyMelee.state === 'playing');
  const thrust = await page.evaluate(() => window.kirbyMelee.config.controls.players[0].thrust);
  await page.keyboard.down(thrust);
  await until('its engine\'s sound', () => window.kirbyMelee.sound.loops.size > 0);
  await page.evaluate((s) => { Object.assign(window, { playedEnough: window.kirbyMelee.world!.time + s }); }, FIGHT_SECONDS);
  await until('the ships to fly', () => window.kirbyMelee.world!.time > (window as unknown as { playedEnough: number }).playedEnough);
  await page.keyboard.up(thrust);
}
