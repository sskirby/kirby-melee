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

/** Is this Safari on an iPhone, where only a home screen icon opens a page full screen? */
export const needsHomeScreen = (): boolean =>
  /iPhone|iPod/.test(navigator.userAgent) && /Version\/\S+ .*Safari/.test(navigator.userAgent) && !document.fullscreenEnabled && !installed();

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
