// The on-screen controls for playing on a phone or tablet: a flight pad under
// the left thumb, the two ability buttons under the right one, and a pause
// button. They hold the same inputs as the player's keys (Keyboard.touch), so
// the simulation, the AI and online play can't tell a thumb from a key.

import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { padInput, PAD_WEDGES } from './touch.ts';
import { cx, playerColor } from './ui-kit.tsx';
import type { Game } from './main.ts';
import type { Input } from './types.ts';

/** The pad's drawn radius in px; a thumb anywhere in the left part of the screen still counts. */
const PAD_R = 78;
/** Resting the thumb this close to the middle holds nothing (coasting). */
const DEADZONE = PAD_R * 0.28;

const ARROWS: Record<number, string> = { [-90]: '←', [-45]: '↖', 0: '↑', 45: '↗', 90: '→' };

/** No text selection, no long-press menu, no page scrolling or zooming under a thumb. */
const NO_GESTURES = 'touch-none select-none [-webkit-touch-callout:none] [-webkit-user-select:none]';

export function TouchControls({ g, p }: { g: Game; p: number }) {
  const [held, setHeld] = useState<Partial<Input>>({});
  const heldRef = useRef(held);
  const hold = (change: Partial<Input>) => {
    const next = { ...heldRef.current, ...change };
    heldRef.current = next;
    g.keys.touch[p] = next;
    setHeld(next);
  };
  // Leaving the match (or pausing) lets go of everything.
  useEffect(() => () => { g.keys.touch[p] = undefined; }, [g, p]);

  const ship = g.world?.ships[p];
  const name = (slot: 'primary' | 'secondary') => ship?.cfg[slot]?.name ?? (slot === 'primary' ? 'Fire' : 'Special');
  return (
    <div id="touch-controls" className={cx('pointer-events-none absolute inset-0 z-10', NO_GESTURES)} style={playerColor(g.colors[p])}
         onContextMenu={(e) => e.preventDefault()}>
      <FlightPad held={held} hold={hold} />
      <div className="absolute right-[max(20px,env(safe-area-inset-right))] bottom-5 flex items-end gap-4">
        <FireButton id="touch-secondary" size="size-[72px]" on={!!held.secondary} set={(on) => hold({ secondary: on })}>{name('secondary')}</FireButton>
        <FireButton id="touch-primary" size="size-[92px] mb-10" on={!!held.primary} set={(on) => hold({ primary: on })}>{name('primary')}</FireButton>
      </div>
      <button id="touch-pause" type="button" aria-label="Pause"
              className="pointer-events-auto absolute top-2.5 left-1/2 size-11 -translate-x-1/2 rounded-full border border-edge bg-space/60 text-lg font-bold"
              onClick={() => g.togglePause()}>II</button>
    </div>);
}

/**
 * The flight pad. Its touch area is the lower left of the screen, so a thumb
 * doesn't have to land exactly on it; where the thumb is from the drawn pad's
 * centre picks the keys (padInput). Sliding the thumb changes them without lifting.
 */
function FlightPad({ held, hold }: { held: Partial<Input>; hold: (change: Partial<Input>) => void }) {
  const pad = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const steer = (e: ReactPointerEvent) => {
    const r = pad.current!.getBoundingClientRect();
    hold(padInput(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2), DEADZONE));
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (finger.current !== null) return; // one thumb flies
    finger.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    steer(e);
  };
  const move = (e: ReactPointerEvent) => { if (e.pointerId === finger.current) steer(e); };
  const up = (e: ReactPointerEvent) => {
    if (e.pointerId !== finger.current) return;
    finger.current = null;
    hold({ thrust: false, left: false, right: false });
  };
  return (
    <div id="touch-pad" className="pointer-events-auto absolute bottom-0 left-0 h-[70%] w-[45%]"
         onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div ref={pad} className="absolute bottom-5 left-[max(20px,env(safe-area-inset-left))] rounded-full border-2 border-(--pc)/60 bg-space/35"
           style={{ width: PAD_R * 2, height: PAD_R * 2 }}>
        {PAD_WEDGES.map(({ deg, flight }) => {
          const lit = flight.thrust === !!held.thrust && flight.left === !!held.left && flight.right === !!held.right;
          const rad = (deg * Math.PI) / 180, d = PAD_R * 0.66;
          return (
            <span key={deg} className={cx('pad-arrow absolute -translate-1/2 text-2xl font-bold transition-opacity', lit ? 'lit text-(--pc) opacity-100' : 'opacity-45')}
                  style={{ left: PAD_R + d * Math.sin(rad), top: PAD_R - d * Math.cos(rad) }}>{ARROWS[deg]}</span>);
        })}
      </div>
    </div>);
}

function FireButton({ id, size, on, set, children }: { id: string; size: string; on: boolean; set: (on: boolean) => void; children: ReactNode }) {
  const end = () => set(false);
  return (
    <div id={id} role="button"
         className={cx('pointer-events-auto flex items-center justify-center rounded-full border-2 border-(--pc) p-1.5 text-center text-2xs leading-tight font-bold',
           size, on ? 'held bg-(--pc)/45' : 'bg-space/45')}
         onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); set(true); }}
         onPointerUp={end} onPointerCancel={end}>{children}</div>);
}

/** Over everything on a touch screen held upright: the arena is wide, so ask for it sideways. */
export const RotateNote = () => (
  <div id="rotate-note" className="fixed inset-0 z-40 flex-col [display:none] items-center justify-center gap-3 bg-veil p-6 text-center text-xl portrait:pointer-coarse:flex">
    <span className="text-5xl">⟳</span>
    Turn your phone sideways to play.
  </div>);
