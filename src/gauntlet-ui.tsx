// The gauntlet's screens: its side of the menu, the choice between two fights, and its part of the
// result screen. The rules are in src/gauntlet.ts, and Game (src/main.ts) runs it.

import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode, MouseEvent as ReactMouseEvent } from 'react';
import { keyLabel } from './input.ts';
import { SKILL_NAMES } from './skill.ts';
import { scoreText } from './teams.ts';
import { Button, CardList, cx, Hint, Note, Overlay, Panel, Sub, Title, useKeysTakeFocus } from './ui-kit.tsx';
import type { GauntletRun, Offer } from './gauntlet.ts';
import type { Game } from './main.ts';
import type { Result } from './ui.tsx';

type GameProps = { g: Game };

const pointsText = (points: number): string => `${points.toLocaleString('en')} point${points === 1 ? '' : 's'}`;
const crewText = (crew: number): string => `${crew} crew`;

// ---------------------------------------------------------------- menu

/** Beside the ship list, where the second player's would be: how a run goes, and the best ones so far. */
export function GauntletPanel({ g }: GameProps) {
  const { fights } = g.config.gauntlet;
  return (
    <Panel color="var(--color-gold)" id="gauntlet" className={cx('flex w-[380px] flex-col px-3.5 py-3 phone:min-w-0 phone:flex-1 phone:overflow-y-auto phone:px-2.5 phone:py-1.5', !g.touchUi && 'min-[960px]:max-[1110px]:w-[calc(50vw-175px)]' /* as the player's column */)}>
      <h2 className="m-0 mb-2 text-lg text-gold phone:mb-1 phone:text-sm">{fights.length} fight{fights.length === 1 ? '' : 's'}, one ship</h2>
      <ul className="m-0 mb-3 flex list-none flex-col gap-1 p-0 text-sm opacity-85 phone:mb-1.5 phone:gap-0 phone:text-xs">
        <li>Your crew carries over. Lose your ship and the run is over.</li>
        <li>Upgrades last for the whole run.</li>
        <li>Stronger opponents, a weaker ship and more crew left earn more points.</li>
      </ul>
      <h3 className="m-0 mb-1.5 text-md phone:text-xs">Your best runs</h3>
      <BestRuns g={g} className="min-h-0 flex-1" />
    </Panel>);
}

/** This browser's best runs. The one just played stands out. */
function BestRuns({ g, className }: GameProps & { className: string }) {
  const runs = g.bestRuns, latest = g.gauntlet?.over ? g.runRank : -1;
  if (!runs.length) return <p className="none m-0 text-sm opacity-70 phone:text-xs">{g.keepsRuns ? 'None yet. Win a fight to get on the list.' : NOT_KEPT}</p>;
  return (
    <CardList className={cx('best-runs m-0 pl-0', className)}>
      {runs.map((r, i) => (
        <li key={r.at} aria-current={i === latest || undefined} className={cx('flex flex-none items-baseline gap-2 rounded-md border px-2.5 py-1 text-sm tabular-nums phone:py-0.5 phone:text-xs', i === latest ? 'border-gold bg-white/6' : 'border-line')}>
          <span className="w-5 flex-none text-right opacity-60 phone:w-3.5">{i + 1}</span>
          <span className="min-w-0 flex-1 wrap-anywhere">{g.shipById(r.ship)?.name ?? 'A ship you no longer have'}</span>
          <span className={cx('flex-none text-xs', r.won >= r.of ? 'text-gold' : 'opacity-70')}>{r.won >= r.of ? 'Cleared' : `${r.won} of ${r.of}`}</span>
          <b className="w-12 flex-none text-right phone:w-9">{r.points.toLocaleString('en')}</b>
        </li>))}
    </CardList>);
}

const NOT_KEPT = 'Runs with tweaked ships or rules are not kept.';

// ---------------------------------------------------------------- in a fight

/** Between the two HUD panels: which fight this is, and the points so far. */
export const RunLine = ({ g }: GameProps) => (g.gauntlet && !g.overlay
  ? <div id="run-line" className={cx('absolute left-1/2 -translate-x-1/2 rounded-md bg-space/60 px-2.5 py-1 text-sm whitespace-nowrap tabular-nums max-[760px]:[display:none] phone:[display:none]', g.touchUi && 'top-15' /* below the pause button */)}>{fightName(g.gauntlet)} · {pointsText(g.gauntlet.points)}</div>
  : null);

const fightName = (run: GauntletRun): string => `Fight ${run.fight.number} of ${run.length}`;

// ---------------------------------------------------------------- between two fights

function offerText(run: GauntletRun, offer: Offer): { name: string; what: string } {
  if ('upgrade' in offer) return { name: offer.upgrade.name, what: offer.upgrade.description };
  if (!offer.repair) return { name: 'Carry on', what: 'On to the next fight' };
  return { name: 'Repair', what: `${crewText(offer.repair)} back aboard, for ${run.crew + offer.repair} of ${run.ship.crew}` };
}

/** What there is to pick from. (If the next fight failed to start, the pick is made and only that is left to try again.) */
const offersOf = ({ offers }: GauntletRun): readonly Offer[] => (offers.length ? offers : [{ repair: 0 }]);

const wonTitle = (run: GauntletRun): string => `Fight ${run.won} of ${run.length} won`;
const wonSub = ({ gained, points }: GauntletRun): string => `+${pointsText(gained.points)}, ${points.toLocaleString('en')} in all`;
const crewLine = ({ crew, ship, gained }: GauntletRun): string => `${ship.name}: ${crew} of ${ship.crew} crew${gained.crew ? `, ${gained.crew} of them just back` : ''}.`;
const nextLine = ({ fight }: GauntletRun): string => `${fight.ship.name}, ${SKILL_NAMES[fight.skill]} pilot, balance score ${scoreText(fight.ship.score)}`;

/** The same screen in words, for a screen reader. */
export function gauntletNews({ gauntlet: run }: Game): string {
  if (!run) return '';
  const offers = offersOf(run).map((o) => offerText(run, o)).map(({ name, what }) => `${name}: ${what}.`);
  return `${wonTitle(run)}. ${wonSub(run)}. ${crewLine(run)} Next: ${nextLine(run)}. Pick one: ${offers.join(' ')}`;
}

type Press = (act: () => void) => { onPointerDown: (e: ReactPointerEvent) => void; onClick: (e: ReactMouseEvent) => void };

/**
 * For the buttons of a screen that comes up unasked, under the thumbs that were flying: a press counts only once the
 * screen has been there for a moment (Game.dialogGrace), and a finger's only if it came down on that button. One still
 * down from the fight may be lifted over it, and a browser can take that for a tap.
 */
function useFreshPress(g: Game): Press {
  const touched = useRef<EventTarget | null>(null);
  return (act) => ({
    onPointerDown: (e) => { touched.current = e.currentTarget; },
    onClick: (e) => {
      const { nativeEvent: click } = e, byTouch = 'pointerType' in click && click.pointerType === 'touch';
      if (g.dialogGrace <= 0 && (!byTouch || touched.current === e.currentTarget)) act();
    },
  });
}

/** A fight is won: pick what the ship gets before the next. */
export function GauntletBetween({ g, roasts, leave }: GameProps & { roasts: ReactNode; leave: (press: Press) => ReactNode }) {
  const run = g.gauntlet;
  const { players } = g.config.controls;
  useKeysTakeFocus(players.flatMap((k) => [k.left, k.right, k.thrust, k.down]));
  const press = useFreshPress(g);
  if (!run) return null;
  const choose = (i: number) => { if (g.gauntletChoice !== i) { g.gauntletChoice = i; g.render(); } };
  const [{ left, right }] = players;
  return (
    <Overlay id="gauntlet-between" dense>
      <Title color={g.colors[0]}>{wonTitle(run)}</Title>
      <p className="gained m-0 text-lg text-gold tabular-nums">{wonSub(run)}</p>
      {roasts}
      <Sub>{crewLine(run)}</Sub>
      <div className="offers flex max-w-[96vw] items-stretch justify-center gap-3 max-[500px]:flex-col phone:gap-2">
        {offersOf(run).map((offer, i) => {
          const { name, what } = offerText(run, offer);
          return (
            <Button key={i} data-offer={i} selected={g.gauntletChoice === i} onFocus={() => choose(i)} {...press(() => g.chooseOffer(i))}
                    className="flex w-56 flex-col items-center gap-1 px-3 py-3 max-[500px]:w-72 phone:py-2">
              <span className="text-lg font-bold">{name}</span>
              <span className="text-sm opacity-80">{what}</span>
            </Button>);
        })}
      </div>
      <p className="next m-0 text-center text-md">Next: <b className="cursor-help" data-tip-ship={run.fight.ship.id} style={{ color: g.colors[1] }}>{run.fight.ship.name}</b>{nextLine(run).slice(run.fight.ship.name.length)}</p>
      <Hint>{g.touchUi ? 'Tap one, and the next fight starts.' : `${keyLabel(left)} and ${keyLabel(right)} choose, Enter confirms. The next fight starts at once.`}</Hint>
      {leave(press)}
    </Overlay>);
}

// ---------------------------------------------------------------- result

/** How a run ended. */
export function gauntletResult(g: Game): Result | null {
  const run = g.gauntlet;
  if (!run?.over) return null;
  const { ship, skill, number } = run.fight;
  if (run.cleared) return { title: 'Gauntlet cleared!', color: g.colors[0], sub: `${run.base.name} beat ${run.length === 1 ? 'the only ship that came' : `all ${run.length}`}, with ${crewText(run.crew)} left` };
  const who = `${ship.name} (${SKILL_NAMES[skill]})`;
  return { title: 'Run over', color: g.colors[1], sub: (g.resultWorld ?? g.world)?.winner === -1 ? `You and the ${who} took each other out in fight ${number} of ${run.length}` : `The ${who} won fight ${number} of ${run.length}` };
}

const RANKS = ['Your best run yet!', 'Your second best run.', 'Your third best run.'];

const rankText = (g: Game): string => (!g.keepsRuns ? NOT_KEPT : g.runRank >= 0 ? RANKS[g.runRank] ?? `Number ${g.runRank + 1} of your best runs.` : '');

/** What the run was worth, for a screen reader. */
export const runScoreNews = (g: Game): string => (g.gauntlet?.over ? `${pointsText(g.gauntlet.points)}. ${rankText(g)}` : '');

/** What the run was worth, and the list it may have got into. */
export function RunScore({ g }: GameProps) {
  const run = g.gauntlet;
  if (!run) return null;
  return (
    <>
      <p id="run-points" className="m-0 text-2xl font-bold text-gold tabular-nums">{pointsText(run.points)}</p>
      <Note>{rankText(g)}</Note>
      {/* (A phone has no room for it here: the menu shows it.) */}
      {g.bestRuns.length > 0 && <div className="w-[380px] max-w-[92vw] phone:[display:none]"><BestRuns g={g} className="max-h-[26vh]" /></div>}
    </>);
}
