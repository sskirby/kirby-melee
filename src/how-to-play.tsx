// The How to play screen, opened from the menu: what a new player needs to know before the first fight.
// It says how the shipped config plays, apart from the keys, which are the ones in use. The README's
// opening and Controls sections say the same at more length: keep the two in step.

import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { keyLabel } from './input.ts';
import { Button, cx, Overlay, playerColor, Title } from './ui-kit.tsx';
import type { Game } from './main.ts';

/** What the menu's Hazards switch does (src/hazard-level.ts). */
export const HAZARDS_HELP = 'High brings more asteroids, more and bigger stars and black holes, and more frequent flares and jets. Low brings less of it all.';

/** One subject: a heading and a few short sentences. */
const Topic = ({ title, className, children }: { title: string; className?: string; children: ReactNode }) => (
  <section className={cx('rounded-lg border border-line bg-panel/85 px-3.5 py-2.5 phone:px-3 phone:py-2 [&_p]:m-0 [&_p+p]:mt-1.5', className)}>
    <h2 className="m-0 mb-1 text-md text-gold">{title}</h2>
    {children}
  </section>);

export function HowToPlay({ g }: { g: Game }) {
  // For the keyboard. (Not autoFocus, which would scroll a small window down to where the button belongs.)
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  return (
    <Overlay id="how-to-play" dim="dark" bar={!!g.online} dense>
      <Title>How to play</Title>
      {/* No cell is left empty: ten in two columns, nine in three, where Hazards is beside Flying, the other tall one. */}
      <div className="grid w-[1000px] max-w-[96vw] shrink-0 grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 phone:gap-2">
        <Topic title="Goal" className="min-[560px]:max-[899px]:col-span-2"><p>Two ships fight until one is destroyed. Take the other ship's crew down to zero before it does that to yours.</p></Topic>
        <Topic title="Crew"><p>Crew is your ship's health. It doesn't grow back, so every hit counts. At zero, the ship explodes.</p></Topic>
        <Topic title="Energy"><p>Both of your ship's abilities use energy. It refills by itself, faster on some ships than on others.</p></Topic>
        <Topic title="Flying" className="min-[560px]:col-span-2">
          {g.touchUi ? <TouchHelp /> : <KeysHelp g={g} />}
          <p>Nothing slows you down in space: let go of thrust and you keep drifting. To stop, turn round and thrust the other way.</p>
          <p>The arena has no walls. Fly off one edge and you come back on the opposite one.</p>
        </Topic>
        <Topic title="Gravity" className="min-[900px]:order-2 min-[900px]:col-span-2">
          <p>The planet in the middle pulls in ships, asteroids and solid shots, and crashing into it costs crew: more, the faster you hit. If you are in too deep to climb straight out, an arrow by your ship shows which way to thrust.</p>
        </Topic>
        <Topic title="Slingshot" className="min-[900px]:order-2"><p>Inside the dashed ring around the planet, thrust can push you past your top speed. Dive in, thrust, and shoot out the other side.</p></Topic>
        <Topic title="Hazards" className="min-[560px]:max-[899px]:col-span-2 min-[900px]:order-1">
          <p>Some fights are around a star, whose flares shut ships down for a moment, or a black hole, whose jets fling them away. The area about to be hit is marked first.</p>
          <p><b>Hazards</b> on the menu: {HAZARDS_HELP}</p>
        </Topic>
      </div>
      {/* Always in view, however far a small window has to scroll. */}
      <div className="sticky bottom-0 z-1 flex w-full shrink-0 justify-center max-[899px]:bg-veil/90 phone:bg-veil/90">
        <Button id="btn-how-close" big ref={back} className="phone:px-7 phone:py-1.5 phone:text-lg" onClick={() => g.showHowToPlay(false)}>Back to the menu {!g.touchUi && <small>(Esc)</small>}</Button>
      </div>
    </Overlay>);
}

/** What each player's keys do in a fight. Online a player flies with either set. */
function KeysHelp({ g }: { g: Game }) {
  const { players, pause } = g.config.controls;
  return (
    <>
      <table className="mb-1.5 w-full text-left [&_td]:pr-2 [&_th]:pr-2 [&_th]:font-normal">
        <thead className="text-xs opacity-70"><tr><th></th><th>Turn</th><th>Thrust</th><th>Primary</th><th>Special</th></tr></thead>
        <tbody>
          {players.map((k, i) => (
            <tr key={i} className="font-bold" style={playerColor(g.colors[i])}>
              <th className="text-(--pc)">Player {i + 1}</th><td>{keyLabel(k.left)} / {keyLabel(k.right)}</td><td>{keyLabel(k.thrust)}</td><td>{keyLabel(k.primary)}</td><td>{keyLabel(k.secondary)}</td>
            </tr>))}
        </tbody>
      </table>
      <p>{g.online && 'Online, you can use either set. '}Hold an ability's key to keep using it. {pause && pause !== 'Escape' ? `Esc or ${keyLabel(pause)}` : 'Esc'} pauses.</p>
    </>);
}

const TouchHelp = () => (
  <p>Touch the lower left of the screen and drag: your ship turns to where you point, and thrusts when you push past the inner ring. The two buttons on the right are your ship's abilities. The II button at the top pauses.</p>);
