// The real game under plain Node (not a test file itself): Game (src/main.ts) with its menus, HUD and
// keys, in a page made by happy-dom. It takes a fraction of a browser test's time.
//
// Such a page has no layout, no styles and no pictures: nothing has a size or a place, and nothing is
// drawn. Nor does it move the focus as a browser does. And it has no sound, which stays locked: a press of the
// mute key only ever tries to unlock it, or takes the mute off. A test of any of those goes in e2e/.
import { registerHooks } from 'node:module';
import { readdir, readFile } from 'node:fs/promises';
import { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Window, BrowserErrorCaptureEnum } from 'happy-dom';
import { transformWithOxc } from 'vite';
import { loadConfig } from '../src/config.ts';
import { tweakedReadJson } from '../src/tweaks.ts';
import { pictureless } from './fakes/canvas.ts';
import { fakeGpu } from './fakes/gpu.ts';
import { readJson } from './helpers.ts';
import type { Game as RealGame } from '../src/main.ts';
import type { TweakFiles } from '../src/types.ts';

// Node runs .ts by stripping the types, but doesn't read the JSX of .tsx files.
const SRC = new URL('../src/', import.meta.url);
const compiled = new Map<string, string>();
for (const name of (await readdir(SRC)).filter((f) => f.endsWith('.tsx'))) {
  const url = new URL(name, SRC);
  compiled.set(url.href, (await transformWithOxc(await readFile(url, 'utf8'), name, { jsx: { runtime: 'automatic' } })).code);
}
registerHooks({
  load(url, context, next) {
    const source = compiled.get(url);
    return source === undefined ? next(url, context) : { format: 'module', source, shortCircuit: true };
  },
});

/** What the game uses of a browser's globals. */
const GLOBALS = ['document', 'location', 'history', 'navigator', 'localStorage', 'sessionStorage', 'Event', 'KeyboardEvent', 'MutationObserver',
  'Element', 'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement'] as const;

/** Show a new page, with what index.html has in it. */
function newPage(): Window {
  const page = new Window({
    url: 'http://localhost/', width: 1400, height: 900,
    settings: { errorCapture: BrowserErrorCaptureEnum.disabled }, // an error in a listener reaches the test
  });
  page.document.body.innerHTML = '<canvas id="view"></canvas><div id="ui"></div><div id="tweaks" hidden></div>';
  page.HTMLCanvasElement.prototype.getContext = pictureless as unknown as typeof page.HTMLCanvasElement.prototype.getContext;
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('window', page);
  for (const name of GLOBALS) set(name, page[name]);
  return page;
}

newPage(); // (some of the game's files look at the page as they load)
// An error in a React event handler fails the test.
globalThis.reportError = (err) => { queueMicrotask(() => { throw err; }); };
const { Game } = await import('../src/main.ts');

const shipped = await loadConfig(readJson);

/** What `KeyboardEvent.key` says for the key with this `code` on a US keyboard. Shift changes only the letters here. */
function keyName(code: string, shift: boolean): string {
  const letter = /^Key(.)$/.exec(code)?.[1];
  if (letter) return shift ? letter : letter.toLowerCase();
  const names: Record<string, string> = { Space: ' ', Period: '.', Slash: '/', Comma: ',', Semicolon: ';', Minus: '-', Equal: '=' };
  return names[code] ?? code.replace(/^Digit/, '').replace(/^(Control|Meta|Shift|Alt)(Left|Right)$/, '$1');
}

/** The game in its page, and the players at it. */
export class TestPage {
  readonly game: RealGame;
  readonly window: Window;
  /** The keys held down, by `code`. */
  held = new Set<string>();

  constructor(game: RealGame, window: Window) { this.game = game; this.window = window; }

  /** Play this many frames of 1/60 s. */
  tick(frames = 1): void { for (let i = 0; i < frames; i++) this.game.tick(1 / 60); }

  /** Play frames until `done`, and fail if that takes more than `most`. */
  tickUntil(done: () => boolean, most: number): void {
    for (let i = 0; !done(); i++) {
      assert.ok(i < most, `not after ${most} frames: ${done}`);
      this.tick();
    }
  }

  private key(type: 'keydown' | 'keyup', code: string, repeat = false): KeyboardEvent {
    const at = document.activeElement ?? document.body;
    assert.ok(!(at instanceof HTMLButtonElement && (code === 'Enter' || code === 'Space')), 'a browser would press the button that has the focus: test that in e2e/');
    const holds = (name: string) => [...this.held].some((c) => c.startsWith(name));
    const e = new KeyboardEvent(type, { code, key: keyName(code, holds('Shift')), repeat, ctrlKey: holds('Control'), metaKey: holds('Meta'), shiftKey: holds('Shift'), bubbles: true, cancelable: true });
    at.dispatchEvent(e);
    return e;
  }

  /** Hold a key down (by `code`). Again while it is held is the system repeating it. */
  down(code: string): KeyboardEvent {
    const repeat = this.held.has(code);
    this.held.add(code);
    return this.key('keydown', code, repeat);
  }

  up(code: string): void {
    this.held.delete(code);
    this.key('keyup', code);
  }

  /** Press a key and let it go, and play the frame that sees it. */
  press(code: string): void {
    this.down(code);
    this.up(code);
    this.tick();
  }

  all(selector: string): HTMLElement[] { return [...document.querySelectorAll<HTMLElement>(selector)]; }

  /** The one element for this selector. */
  one(selector: string): HTMLElement {
    const all = this.all(selector);
    assert.equal(all.length, 1, `elements for ${selector}`);
    return all[0];
  }

  /** The words in the one element for this selector. */
  text(selector: string): string { return this.one(selector).textContent.replace(/\s+/g, ' ').trim(); }

  /** Click the one element for this selector, or the button inside it with these words or this title. */
  click(selector: string, button?: string): void {
    let at = this.one(selector);
    if (button !== undefined) {
      const named = [...at.querySelectorAll('button')].filter((b) => b.textContent.trim() === button || b.title === button);
      assert.equal(named.length, 1, `buttons called ${button} in ${selector}`);
      at = named[0];
    }
    assert.ok(!at.matches(':disabled'), `${button ?? selector} can be pressed`);
    at.click();
  }

  /** The players look at another window. */
  blur(): void { this.window.dispatchEvent(new this.window.Event('blur')); }

  /** Destroy these players' ships, and play on until the match or duel is called. */
  destroy(...players: number[]): void {
    const world = this.game.world!;
    for (const i of players) world.damageShip(world.ships[i], 999);
    this.tickUntil(() => this.game.state !== 'playing', 300);
  }
}

let open: TestPage | null = null;

function close(): void {
  if (!open) return;
  const { game, window: page } = open;
  open = null;
  if (game.online) game.leaveOnline({ quiet: true });
  clearTimeout(game.toastTimer); // (or it would keep Node waiting)
  void page.happyDOM.close();
}
afterEach(close);

/**
 * Open the game's menu in a new page, with these saved tweaks. Its clock stands still but for `tick`. `saved`: what
 * the browser remembers from before (localStorage), as an earlier page left it.
 */
export async function openGame({ tweaks: files = {}, saved = {} }: { tweaks?: TweakFiles; saved?: Record<string, string> } = {}): Promise<TestPage> {
  close();
  const page = newPage(), tweaked = Object.keys(files).length;
  for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
  const config = tweaked ? await loadConfig(tweakedReadJson(readJson, files)) : structuredClone(shipped);
  const game = new Game(config, { files, tweaked, saved: tweaked }, fakeGpu());
  game.setManual();
  game.setRendering(false);
  game.startDemo();
  open = new TestPage(game, page);
  return open;
}
