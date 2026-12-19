// The on-screen controls for playing on a phone or tablet: an aiming stick
// under the left thumb, the two ability buttons under the right one, and a
// pause button. They hold the same inputs as the player's keys (Keyboard.touch), so
// the simulation, the AI and online play can't tell a thumb from a key.

import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { stickInput } from './touch.ts';
import type { Stick } from './touch.ts';
import { cx, playerColor } from './ui-kit.tsx';
import type { Game } from './main.ts';
import type { Input } from './types.ts';

/** The stick's ring: the farthest the knob goes, and where thrust starts. */
const RING_R = 80;
const THRUST_AT = 46;
/** A thumb resting this close to where it landed asks for nothing. */
const DEADZONE = 10;

/** No text selection, no long-press menu, no page scrolling or zooming under a thumb. */
const NO_GESTURES = 'touch-none select-none [-webkit-touch-callout:none] [-webkit-user-select:none]';

export function TouchControls({ g, p }: { g: Game; p: number }) {
  const [held, setHeld] = useState<Partial<Input> & Partial<Stick>>({});
  const heldRef = useRef(held);
  const hold = (change: Partial<Input> & Partial<Stick>) => {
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
      <AimStick thrust={!!held.thrust} hold={hold} />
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
 * The aiming stick. It floats: it centres where the thumb lands in the lower
 * left of the screen, and follows a thumb that drags past its ring. Pointing
 * sets the heading to turn to (stickInput); past the inner ring it thrusts.
 */
function AimStick({ thrust, hold }: { thrust: boolean; hold: (change: Partial<Stick>) => void }) {
  const area = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const [stick, setStick] = useState<{ ox: number; oy: number; x: number; y: number } | null>(null);
  const at = (e: ReactPointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const steer = (st: { ox: number; oy: number; x: number; y: number }) => {
    let { ox, oy } = st;
    const d = Math.hypot(st.x - ox, st.y - oy);
    if (d > RING_R) { ox = st.x - ((st.x - ox) * RING_R) / d; oy = st.y - ((st.y - oy) * RING_R) / d; } // drag the ring along
    setStick({ ...st, ox, oy });
    hold(stickInput(st.x - ox, st.y - oy, DEADZONE, THRUST_AT));
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (finger.current !== null) return; // one thumb flies
    finger.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = at(e);
    steer({ ox: p.x, oy: p.y, ...p });
  };
  const move = (e: ReactPointerEvent) => { if (e.pointerId === finger.current && stick) steer({ ...stick, ...at(e) }); };
  const up = (e: ReactPointerEvent) => {
    if (e.pointerId !== finger.current) return;
    finger.current = null;
    setStick(null);
    hold({ aim: null, thrust: false });
  };
  const ring = (x: number, y: number, r: number, className: string) => (
    <div className={cx('absolute -translate-1/2 rounded-full', className)} style={{ left: x, top: y, width: r * 2, height: r * 2 }} />);
  return (
    <div id="touch-stick" ref={area} className="pointer-events-auto absolute bottom-0 left-0 h-[75%] w-1/2"
         onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {stick
        ? <>
            {ring(stick.ox, stick.oy, RING_R, 'border-2 border-(--pc)/60 bg-space/30')}
            {ring(stick.ox, stick.oy, THRUST_AT, 'border border-dashed border-(--pc)/50')}
            {ring(stick.x, stick.y, 22, cx('knob border-2 border-(--pc)', thrust ? 'thrusting bg-(--pc)/60' : 'bg-space/60'))}
          </>
        : <div className="absolute bottom-6 left-[max(24px,env(safe-area-inset-left))] flex flex-col items-center gap-1 opacity-60">
            <div className="rounded-full border-2 border-dashed border-(--pc)/60" style={{ width: RING_R * 2, height: RING_R * 2 }} />
            <span className="text-2xs">Drag to aim · farther to thrust</span>
          </div>}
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
