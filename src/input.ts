// Keyboard state for any number of players sharing one keyboard.

import type { ControlsConfig, Input } from './types.ts';

export class Keyboard {
  controls: ControlsConfig;
  down = new Set<string>();
  /** Keys pressed since last poll (for menus/pause). */
  pressed = new Set<string>();
  /** Keys pressed or auto-repeated by the OS (held down) since last poll, for menu lists. */
  typed = new Set<string>();

  constructor(controls: ControlsConfig) {
    this.controls = controls;
    const gameKeys = new Set(controls.players.flatMap((p) => Object.values(p)));
    if (controls.pause) gameKeys.add(controls.pause);
    if (controls.mute) gameKeys.add(controls.mute);
    if (controls.mode) gameKeys.add(controls.mode);
    window.addEventListener('keydown', (e) => {
      if (gameKeys.has(e.code) && !(e.target instanceof HTMLSelectElement)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.typed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  /** The input object the simulation expects, for player `i`. */
  player(i: number): Input {
    const k = this.controls.players[i];
    const d = this.down;
    return { thrust: d.has(k.thrust), left: d.has(k.left), right: d.has(k.right), primary: d.has(k.primary), secondary: d.has(k.secondary) };
  }

  /** Was this key pressed since the last clearPressed()? Takes the press, so only one caller sees it. An unbound key (undefined) never is. */
  consume(code: string | undefined): boolean {
    if (code === undefined) return false;
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    this.typed.delete(code);
    return had;
  }

  /**
   * Like consume(), but a held key also counts each time it repeats, at the
   * delay and rate set in the player's OS (the browser's keydown repeats).
   */
  consumeRepeating(code: string | undefined): boolean {
    if (code === undefined) return false;
    const had = this.typed.has(code);
    this.pressed.delete(code);
    this.typed.delete(code);
    return had;
  }

  clearPressed() { this.pressed.clear(); this.typed.clear(); }
}

/** Human-readable key name for the help text. */
export function keyLabel(code: string): string {
  return code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Arrow(.*)/, (_, d: string) => ({ Up: '↑', Down: '↓', Left: '←', Right: '→' } as Record<string, string>)[d] ?? d)
    .replace('Period', '.')
    .replace('Slash', '/')
    .replace('Comma', ',')
    .replace('Semicolon', ';')
    .replace('Minus', '-')
    .replace('Equal', '=');
}
