// The How to play screen, opened from the menu or the pause screen: what a new player needs to know before the first fight.
// It says how the shipped config plays, apart from the keys and the power-ups, which are the ones in use. The README's
// opening and Controls sections say the same at more length: keep the two in step.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { keyLabel } from './input.ts';
import { hasHazard, MINIATURE, type MiniatureHazard } from './miniature.ts';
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

/** How it goes for two (src/coop.ts), against so many pairs. */
export const coopHelp = (fights: number): string =>
  `Two players side by side against ${fights === 1 ? 'a pair of computer ships' : `${fights} ever stronger pairs of computer ships. Each keeps their own crew and picks their own repairs and upgrades`}. ` +
  'If one ship is lost, win the fight and it is towed home. If both are lost, the run is over.';

/** How the daily run differs (src/day.ts). */
export const DAILY_HELP = 'Everyone flies the same ship today, against the same opponents and with the same upgrades to pick from. Fly it as often as you like: your best run counts.';

/** What the campaign is about (src/campaign.ts). */
export const CAMPAIGN_HELP = 'Lead an ark ship through a galaxy that the Dominion holds, turn by turn. Find metal, crew and plans, build a fleet, and beat the flagship before it comes for you. Some planets make it weaker once you free them.';

/** One subject: a heading and a few short sentences. */
const Topic = ({ title, className, children }: { title: string; className?: string; children: ReactNode }) => (
  <section className={cx('rounded-lg border border-line bg-panel/85 px-3.5 py-2.5 phone:px-3 phone:py-2 [&_p]:m-0 [&_p+p]:mt-1.5', className)}>
    <h2 className="m-0 mb-1 text-md text-gold">{title}</h2>
    {children}
  </section>);

/** What a hazard does, beside a small fight in which one catches a ship. */
const Hazard = ({ g, of, children }: { g: Game; of: MiniatureHazard; children: ReactNode }) => (
  <div className="flex items-center gap-2.5" data-hazard={of}>
    {hasHazard(g.config, of) && <HazardPicture g={g} of={of} />}
    <p className="min-w-0 flex-1">{children}</p>
  </div>);

function HazardPicture({ g, of }: { g: Game; of: MiniatureHazard }) {
  const canvas = useRef<HTMLCanvasElement>(null), { config } = g;
  useEffect(() => g.addMiniature(canvas.current!, of), [g, config, of]);
  return <canvas ref={canvas} aria-hidden="true" style={MINIATURE} className="flex-none rounded-md border border-line bg-space" />;
}

/** `wait`: over a pause online, why the match stands still, in place of the title and always in view. */
export function HowToPlay({ g, wait }: { g: Game; wait?: ReactNode }) {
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
      <div className={cx('relative', !!wait && 'sticky top-0 z-1 min-h-28 w-full shrink-0 bg-veil/90')}><div className={cx(!!wait && 'invisible')}><Title>How to play</Title></div>{wait}</div>
      {/* No cell is left empty, in two columns or four. In four, the power-ups fill the last one from top to bottom. */}
      <div className="grid w-[1310px] max-w-[96vw] shrink-0 grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[900px]:grid-cols-4 phone:gap-2">
        <Topic title="Goal" className="min-[900px]:col-span-2"><p>Take the other ship's crew down to zero, and it explodes. Crew doesn't grow back. Alone? Try the <b>Gauntlet</b> (for two as well) or <b>Campaign</b>. To learn a ship, make Player 2 a <b>Target</b>.</p></Topic>
        <Topic title="Energy"><p>Both of your ship's abilities use energy. It refills by itself, faster on some ships.</p></Topic>
        <Topic title="Flying" className="min-[560px]:col-span-2">
          {g.touchUi ? <TouchHelp /> : <KeysHelp g={g} />}
          <p>Let go of thrust and you keep drifting. To stop, turn round and thrust the other way.</p>
          <p>Fly off one edge of the arena and you come back on the opposite one.</p>
        </Topic>
        <Topic title="Gravity">
          <p>The planet in the middle pulls in ships, asteroids and solid shots. Crashing into it costs crew: the faster, the more. In too deep to climb straight out? An arrow by your ship shows which way to thrust.</p>
        </Topic>
        <Topic title="Hazards" className="min-[560px]:col-span-2 min-[560px]:max-[900px]:order-1">
          <div className="grid gap-x-4 gap-y-2 min-[560px]:grid-cols-2">
            <Hazard g={g} of="flare"><b>Stars</b> throw flares that shut ships down.</Hazard>
            <Hazard g={g} of="jets"><b>Black holes</b> fire jets that fling ships away.</Hazard>
          </div>
          <p className="mt-1.5!">The area is marked first. Both burn up missiles, mines and drones. <b>Hazards</b> on the menu: {HAZARDS_HELP}</p>
        </Topic>
        <Topic title="Slingshot"><p>Inside the dashed ring around the planet, your engine is stronger and can push you past your top speed. Dive in, thrust, and shoot out the other side.</p></Topic>
        <PowerUps g={g} />
        {/* The menu says this over the ship list, except on a phone, which has no room for it there. */}
        <Topic title="Gauntlet" className="order-3 [display:none] phone:block min-[560px]:col-span-2 min-[900px]:col-span-4">
          <p>{gauntletHelp(g.config.gauntlet.fights.length)}</p>
          <p><b>Today's run</b>: {DAILY_HELP}</p>
        </Topic>
        <Topic title="Campaign" className="order-3 [display:none] phone:block min-[560px]:col-span-2 min-[900px]:col-span-4">
          <p>{CAMPAIGN_HELP}</p>
        </Topic>
      </div>
      {/* Always in view, however far a small window has to scroll. It reaches down over the overlay's own padding, so that no text shows under it. */}
      <div className={cx('sticky z-1 flex w-full shrink-0 justify-center', g.online ? '-bottom-14 -mb-14 pb-14' : '-bottom-3 -mb-3 pb-3 phone:-bottom-1.5 phone:-mb-1.5 phone:pb-1.5', scrolls && 'bg-veil/90')}>
        <Button id="btn-how-close" big ref={back} className={BAR_BUTTON} onClick={() => g.showHowToPlay(false)}>{g.overlay === 'menu' ? 'Back to the menu' : 'Back'} {!g.touchUi && <small>(Esc)</small>}</Button>
      </div>
    </Overlay>);
}

/** Every power-up there can be: its picture, and exactly what it does. */
function PowerUps({ g }: { g: Game }) {
  const { enabled, kinds } = g.config.game.powerUps, some = enabled ? kinds.filter((k) => k.weight > 0) : [];
  return (
    <Topic title="Power-ups" className="order-2 min-[560px]:col-span-2 min-[900px]:order-none min-[900px]:col-span-1 min-[900px]:col-start-4 min-[900px]:row-span-3 min-[900px]:row-start-1">
      {some.length === 0 ? <p>The game's settings have them turned off.</p> : <>
        <p>Now and then one drifts in close to the planet. It moves to a ship that comes near, and the first to touch it has it.</p>
        <ul className="m-0 mt-2.5 grid list-none gap-x-4 gap-y-2.5 p-0 min-[560px]:grid-cols-2 min-[900px]:grid-cols-1 phone:mt-2 phone:gap-y-2">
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
  // (A team's colours are for those who are there: without a player 2 theirs is the usual one, unless player 1 has that.)
  const [first, second] = g.config.game.render.playerColors, colors = g.inTeams && !g.crowd[1]?.human ? [g.colors[0], g.colors[0] === second ? first : second] : g.colors;
  return (
    <>
      <table className="mb-1.5 w-full text-left [&_td]:pr-2 [&_td]:wrap-anywhere [&_th]:pr-2 [&_th]:font-normal">
        <thead className="text-xs opacity-70"><tr><th></th><th>Turn</th><th>Thrust</th><th>Primary</th><th>Special</th></tr></thead>
        <tbody>
          {players.map((k, i) => (
            <tr key={i} className="font-bold" style={playerColor(colors[i])}>
              <th className="text-(--pc)">Player {i + 1}</th><td>{keyLabel(k.left)} / {keyLabel(k.right)}</td><td>{keyLabel(k.thrust)}</td><td>{keyLabel(k.primary)}</td><td>{keyLabel(k.secondary)}</td>
            </tr>))}
        </tbody>
      </table>
      <p>{g.online && 'Online, use either set. '}Most abilities repeat while held. {pause && pause !== 'Escape' ? `Esc or ${keyLabel(pause)}` : 'Esc'} pauses.</p>
    </>);
}

const TouchHelp = () => (
  <p>Touch the lower left of the screen and drag: your ship turns to where you point, and thrusts when you push past the inner ring. The two buttons on the right are your ship's abilities. The II button at the top pauses.</p>);
