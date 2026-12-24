// The How to play screen, opened from the menu: what a new player needs to know before the first fight.
// It says how the shipped config plays, apart from the keys and the power-ups, which are the ones in use. The README's
// opening and Controls sections say the same at more length: keep the two in step.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { keyLabel } from './input.ts';
import { PowerUpIcon } from './power-up-ui.tsx';
import { powerUpEffect } from './power-up-words.ts';
import { BAR_BUTTON, Button, cx, Overlay, playerColor, Title } from './ui-kit.tsx';
import type { Game } from './main.ts';

/** What the menu's Hazards switch does (src/hazard-level.ts). */
export const HAZARDS_HELP = 'High brings more asteroids, more stars and black holes, bigger planets, and more frequent flares and jets. Low brings less of it all.';

/** How a run of the gauntlet goes (src/gauntlet.ts), against so many ships. */
export const gauntletHelp = (fights: number): string =>
  (fights === 1 ? 'One computer ship. ' : `${fights} ever harder computer ships, until you lose yours. Crew carries over, and each win brings a repair or a lasting upgrade. `) +
  'Stronger opponents, a weaker ship and more crew left earn more points.';

/** How the daily run differs (src/day.ts). */
export const DAILY_HELP = 'Everyone flies the same ship today, against the same opponents and with the same upgrades to pick from. Fly it as often as you like: your best run counts.';

/** One subject: a heading and a few short sentences. */
const Topic = ({ title, className, children }: { title: string; className?: string; children: ReactNode }) => (
  <section className={cx('rounded-lg border border-line bg-panel/85 px-3.5 py-2.5 phone:px-3 phone:py-2 [&_p]:m-0 [&_p+p]:mt-1.5', className)}>
    <h2 className="m-0 mb-1 text-md text-gold">{title}</h2>
    {children}
  </section>);

/** What a hazard does, beside a small picture of one catching a ship. */
const Hazard = ({ picture, children }: { picture: keyof typeof PICTURES; children: ReactNode }) => (
  <div className="flex items-center gap-2.5" data-hazard={picture}>
    <HazardPicture of={picture} />
    <p className="min-w-0 flex-1">{children}</p>
  </div>);

/** Short loops of the real game, at about twice the size they are shown at. `still` is for who wants no motion. (Vite finds and bundles files named this way, and Node can read it too.) */
const PICTURES = {
  flare: { moving: new URL('./pictures/flare.webp', import.meta.url).href, still: new URL('./pictures/flare-still.webp', import.meta.url).href },
  jets: { moving: new URL('./pictures/jets.webp', import.meta.url).href, still: new URL('./pictures/jets-still.webp', import.meta.url).href },
} as const;

const HazardPicture = ({ of }: { of: keyof typeof PICTURES }) => (
  <picture className="flex-none">
    <source media="(prefers-reduced-motion: reduce)" srcSet={PICTURES[of].still} />
    <img src={PICTURES[of].moving} alt="" width="108" height="72" className="block rounded-md border border-line" />
  </picture>);

export function HowToPlay({ g }: { g: Game }) {
  // For the keyboard. (Not autoFocus, which would scroll a small window down to where the button belongs.)
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  // The arrows are a player's keys, so the browser leaves them to the game: scroll with them here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const way = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!way) return;
      e.preventDefault();
      back.current?.closest('#how-to-play')?.scrollBy(0, way * 40);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Only in a window that scrolls does the button need something behind it.
  const [scrolls, setScrolls] = useState(false);
  const measure = () => { const el = back.current?.closest('#how-to-play'); if (el) setScrolls(el.scrollHeight > el.clientHeight); };
  useLayoutEffect(measure);
  useEffect(() => { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure); }, []);
  return (
    <Overlay id="how-to-play" dim="dark" bar={!!g.online} dense>
      <Title>How to play</Title>
      {/* No cell is left empty, in two columns, three or four. In four, the power-ups fill the last one from top to bottom. */}
      <div className="grid w-[1310px] max-w-[96vw] shrink-0 grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 min-[1000px]:grid-cols-4 phone:gap-2">
        <Topic title="Goal" className="min-[900px]:col-span-2"><p>Take the other ship's crew down to zero, and it explodes. Crew doesn't grow back by itself. Alone? Try the <b>Gauntlet</b>. To get to know a ship, make Player 2 a <b>Target</b>.</p></Topic>
        <Topic title="Energy"><p>Both of your ship's abilities use energy. It refills by itself, faster on some ships.</p></Topic>
        <Topic title="Flying" className="min-[560px]:col-span-2">
          {g.touchUi ? <TouchHelp /> : <KeysHelp g={g} />}
          <p>Let go of thrust and you keep drifting. To stop, turn round and thrust the other way.</p>
          <p>The arena has no walls. Fly off one edge and you come back on the opposite one.</p>
        </Topic>
        <Topic title="Gravity">
          <p>The planet in the middle pulls in ships, asteroids and solid shots, and crashing into it costs crew: more, the faster you hit. If you are in too deep to climb straight out, an arrow by your ship shows which way to thrust.</p>
        </Topic>
        <Topic title="Hazards" className="min-[560px]:col-span-2 min-[560px]:max-[899px]:order-1">
          <div className="grid gap-x-4 gap-y-2 min-[560px]:grid-cols-2">
            <Hazard picture="flare"><b>Stars</b> throw flares that shut ships down.</Hazard>
            <Hazard picture="jets"><b>Black holes</b> fire jets that fling ships away.</Hazard>
          </div>
          <p className="mt-1.5!">The area is marked first. Both burn up missiles, mines and drones. <b>Hazards</b> on the menu: {HAZARDS_HELP}</p>
        </Topic>
        <Topic title="Slingshot"><p>Inside the dashed ring around the planet, your engine is stronger and can push you past your top speed. Dive in, thrust, and shoot out the other side.</p></Topic>
        <PowerUps g={g} />
        {/* The menu says this over the ship list, except on a phone, which has no room for it there. */}
        <Topic title="Gauntlet" className="order-3 [display:none] phone:block min-[560px]:col-span-2 min-[900px]:col-span-3 min-[1000px]:col-span-4">
          <p>{gauntletHelp(g.config.gauntlet.fights.length)}</p>
          <p><b>Today's run</b>: {DAILY_HELP}</p>
        </Topic>
      </div>
      {/* Always in view, however far a small window has to scroll. It reaches down over the overlay's own padding, so that no text shows under it. */}
      <div className={cx('sticky z-1 flex w-full shrink-0 justify-center', g.online ? '-bottom-14 -mb-14 pb-14' : '-bottom-3 -mb-3 pb-3 phone:-bottom-1.5 phone:-mb-1.5 phone:pb-1.5', scrolls && 'bg-veil/90')}>
        <Button id="btn-how-close" big ref={back} className={BAR_BUTTON} onClick={() => g.showHowToPlay(false)}>Back to the menu {!g.touchUi && <small>(Esc)</small>}</Button>
      </div>
    </Overlay>);
}

/** Every power-up there can be: its picture, and exactly what it does. */
function PowerUps({ g }: { g: Game }) {
  const { enabled, kinds } = g.config.game.powerUps, some = enabled ? kinds.filter((k) => k.weight > 0) : [];
  return (
    <Topic title="Power-ups" className="order-2 min-[560px]:col-span-2 min-[900px]:col-span-3 min-[1000px]:order-none min-[1000px]:col-span-1 min-[1000px]:col-start-4 min-[1000px]:row-span-3 min-[1000px]:row-start-1">
      {some.length === 0 ? <p>Your config tweaks turn them off.</p> : <>
        <p>Now and then one drifts in close to the planet. It moves to a ship that comes near, and the first to touch it has it.</p>
        <ul className="m-0 mt-2.5 grid list-none gap-x-4 gap-y-2.5 p-0 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 min-[1000px]:grid-cols-1 phone:mt-2 phone:gap-y-2">
          {some.map((what, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <PowerUpIcon what={what} className="size-9 flex-none" />
              <div className="min-w-0 wrap-anywhere"><b style={{ color: what.color }}>{what.name}</b><br />{powerUpEffect(what)}</div>
            </li>))}
        </ul>
      </>}
    </Topic>);
}

/** What each player's keys do in a fight. Online a player flies with either set. */
function KeysHelp({ g }: { g: Game }) {
  const { players, pause } = g.config.controls;
  return (
    <>
      <table className="mb-1.5 w-full text-left [&_td]:pr-2 [&_td]:wrap-anywhere [&_th]:pr-2 [&_th]:font-normal">
        <thead className="text-xs opacity-70"><tr><th></th><th>Turn</th><th>Thrust</th><th>Primary</th><th>Special</th></tr></thead>
        <tbody>
          {players.map((k, i) => (
            <tr key={i} className="font-bold" style={playerColor(g.colors[i])}>
              <th className="text-(--pc)">Player {i + 1}</th><td>{keyLabel(k.left)} / {keyLabel(k.right)}</td><td>{keyLabel(k.thrust)}</td><td>{keyLabel(k.primary)}</td><td>{keyLabel(k.secondary)}</td>
            </tr>))}
        </tbody>
      </table>
      <p>{g.online && 'Online, you can use either set. '}Most abilities repeat while their key is held. {pause && pause !== 'Escape' ? `Esc or ${keyLabel(pause)}` : 'Esc'} pauses.</p>
    </>);
}

const TouchHelp = () => (
  <p>Touch the lower left of the screen and drag: your ship turns to where you point, and thrusts when you push past the inner ring. The two buttons on the right are your ship's abilities. The II button at the top pauses.</p>);
