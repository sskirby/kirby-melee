// What the game asks of a phone's or tablet's screen: all of it (full screen, or on an iPhone
// the home screen icon that gives it), and that it stays lit while someone waits or watches.
// Browsers differ in what they allow, so everything here does nothing where it isn't allowed.

/** Opened from its home screen icon, the game has the screen to itself already. */
const installed = () => window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;

/** Can the page be made full screen, and isn't it yet? */
export const canGoFullScreen = (): boolean => document.fullscreenEnabled && !document.fullscreenElement && !installed();

/** Ask for the whole screen, held sideways, where the browser allows it (Android and iPads). Only in answer to a tap. */
export function goFullScreen(): void {
  if (!canGoFullScreen()) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {}); // refused or unsupported: play in the page as it is
}

/** Calls `onChange` when the page may have become full screen, or stopped being it. */
export function watchFullScreen(onChange: () => void): void {
  document.addEventListener('fullscreenchange', onChange);
  // (Also this: it can lag behind the event, and canGoFullScreen asks it.)
  window.matchMedia('(display-mode: fullscreen)').addEventListener('change', onChange);
}

/** Safari, Chrome, Firefox and Edge as they are called on an iPhone. Not the browsers inside other apps, most of which can't add to the home screen. */
const ADDS_TO_HOME_SCREEN = /(Version|CriOS|FxiOS|EdgiOS)\/\S+ .*Safari/;

/** Is this an iPhone, where only a home screen icon opens a page full screen, in a browser that can make one? */
export const needsHomeScreen = (): boolean =>
  /iPhone|iPod/.test(navigator.userAgent) && ADDS_TO_HOME_SCREEN.test(navigator.userAgent) && !document.fullscreenEnabled && !installed();

/** Safari itself: others have more than this in their names, some of them a Version too. */
const SAFARI = /\(KHTML, like Gecko\) Version\/(\d+)\S* Mobile\/\S+ Safari\/\S+$/;

/** How to make that icon. Safari has kept Share behind its three dots since version 26, unless its toolbar was changed. */
export const homeScreenSteps = (): string =>
  `${Number(SAFARI.exec(navigator.userAgent)?.[1]) >= 26 ? '••• → ' : ''}Share → Add to Home Screen`;

/** Keeps the screen from going to sleep for as long as it is asked to. */
export class ScreenLight {
  private wanted = false;
  private asking = false;
  private lock: WakeLockSentinel | null = null;

  constructor() {
    // The browser lets the screen sleep again whenever the page is hidden.
    document.addEventListener('visibilitychange', () => { void this.update(); });
    // Safari refuses unless the page was just tapped, so a spectator who came by a link gets it with their first tap.
    window.addEventListener('pointerup', () => { if (this.wanted) void this.update(); });
  }

  keepOn(on: boolean): void {
    if (on === this.wanted) return;
    this.wanted = on;
    void this.update();
  }

  private async update(): Promise<void> {
    if (!this.wanted) {
      const { lock } = this;
      this.lock = null;
      await lock?.release();
      return;
    }
    if (this.asking || (this.lock && !this.lock.released) || document.visibilityState === 'hidden' || !('wakeLock' in navigator)) return;
    this.asking = true;
    try { this.lock = await navigator.wakeLock.request('screen'); } catch { /* refused (a low battery): the screen sleeps as usual */ }
    this.asking = false;
    if (!this.wanted) await this.update(); // let go while asking
  }
}
