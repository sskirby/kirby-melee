// The screens of a melee (src/melee.ts): the seats in the menu, and how a match of up to four players ended.

import type { ReactNode } from 'react';
import { MELEE_SEATS } from './match-flow.ts';
import { PlayerNameBox } from './player-name-box.tsx';
import { SKILL_NAMES } from './skill.ts';
import { Button, cx, Panel } from './ui-kit.tsx';
import type { Game } from './main.ts';
import type { Result } from './ui.tsx';

type GameProps = { g: Game };
type PlayerProps = GameProps & { i: number };

/** "A", "A and B", "A, B and C". */
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// ---------------------------------------------------------------- menu

/** Who has seat i, over their team, in two lines: the second is for your name (offline for what your `keys` do), or a computer's `skill`, which online only the host sets. */
export function SeatHead({ g, i, skill, keys }: PlayerProps & { skill: ReactNode; keys: ReactNode }) {
  const pick = g.picks[i], o = g.online, me = o?.me ?? -1, mine = g.mayKeep(i), host = !o || me === 0;
  const note = !pick.human ? `Skill: ${SKILL_NAMES[pick.skill]}` : pick.away ? 'Switched away' : pick.ready ? '' : i === 0 ? 'Host, choosing' : 'Choosing';
  return (
    // (On a phone in one line, but for a computer's skill, to leave the room to the ships.)
    <div className={cx('mb-2 flex shrink-0 flex-col gap-1 phone:mb-1', mine && cx('phone:flex-row phone:items-center phone:gap-2', pick.ready && 'phone:pr-[84px]'))}>
      <h2 className={cx('m-0 flex h-6 items-center text-lg whitespace-pre text-(--pc) phone:h-5 phone:text-sm', mine && 'phone:shrink-0', pick.ready && cx('pr-[84px]' /* the READY tag */, mine && 'phone:pr-0'))}>
        <span className="name truncate">{mine ? `Player ${i + 1}` : o ? o.nameOf(i) : `Computer ${i + 1}`}</span>{o && mine && !pick.ready && <span className="shrink-0"> (you)</span>}{pick.away && !mine && <span className="shrink-0 [display:none] phone:[display:inline]"> (away)</span>}
      </h2>
      <div className={cx('flex items-center gap-1.5', mine && !o ? 'min-h-8 phone:min-h-6' /* the names of keys can be long */ : 'h-8 phone:h-6', mine ? 'phone:min-w-0 phone:flex-1' : (pick.human || !host) && 'phone:[display:none]')}>
        {mine ? o ? <PlayerNameBox g={g} id="picker-name" className="h-full min-w-0 flex-1 py-0" /> : <><p className="keys m-0 min-w-0 flex-1 text-xs opacity-75">{keys}</p><RemoveSeat g={g} i={i} /></>
          : host && !pick.human
          ? <>{skill}<RemoveSeat g={g} i={i} /></>
          : <span className="seat-note truncate text-sm opacity-75 phone:text-xs">{note}</span>}
      </div>
    </div>);
}

const RemoveSeat = ({ g, i }: PlayerProps) => {
  const who = g.picks[i].human ? 'player' : 'computer';
  return g.mayRemoveSeat(i)
    ? <Button className="remove px-2 py-0.5 text-xs phone:px-1 phone:text-2xs" aria-label={`Remove ${who} ${i + 1}`} title={`Remove this ${who}`} onClick={() => g.removeSeat(i)}>✕</Button>
    : null;
};

/** The seats that nobody has: how to fill them. */
export function OpenSeats({ g }: GameProps) {
  const o = g.online, free = MELEE_SEATS - g.crowd.length;
  if (free <= 0) return null;
  const { link } = g.lobby;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); g.toast('Invite link copied.', 3000); }
    catch { g.toast(`Send your friends the room code: ${o?.code}`); }
  };
  return (
    <Panel color="var(--color-edge)" id="open-seats" className="flex min-w-[190px] flex-1 flex-col items-center justify-center gap-3 border-dashed phone:min-w-[140px] px-3 py-3 text-center phone:gap-1.5 phone:px-2 phone:py-1.5">
      <h2 className="m-0 text-lg phone:text-sm">{free === 1 ? '1 open seat' : `${free} open seats`}</h2>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{!o ? g.maySeatPlayer2 ? 'For computers, or someone at this keyboard' : 'For computers' : o.codeGone ? 'Your room code has stopped working: host again to let others in' : 'Friends can join with the room code'}</p>
      {o && !o.codeGone && <div className="text-3xl font-black tracking-[4px] text-gold select-all phone:text-lg">{o.code}</div>}
      {(!o || o.me === 0) && (
        <>
          {!o && g.maySeatPlayer2 && <Button id="btn-add-player" className="phone:px-2 phone:py-1 phone:text-xs" onClick={() => g.addSeat('player 2')}>Add player 2</Button>}
          {o && link && !o.codeGone && <Button id="btn-seat-link" className="phone:px-2 phone:py-1 phone:text-xs" onClick={copy}>Copy link</Button>}
          <Button id="btn-add-computer" className="phone:px-2 phone:py-1 phone:text-xs" onClick={() => g.addSeat('computer')}>Add computer</Button>
        </>)}
    </Panel>);
}

// ---------------------------------------------------------------- in the fight

/** Whose boxes are on the left and on the right of the screen: whoever flies from it (`own`) first, two of them across from each other. A spectator has two on each side. */
export function sidesOfHud(g: Game, own: readonly number[]): [number[], number[]] {
  const all = (g.world?.ships ?? []).map((_, i) => i);
  if (!own.length) return [all.slice(0, 2), all.slice(2)];
  return [[own[0]], [...own.slice(1), ...all.filter((i) => !own.includes(i))]];
}

/** A dot for each ship that player i has besides the one in the fight: full while it is still to come. */
export function ShipsLeft({ g, i }: PlayerProps) {
  const fleet = g.world?.fleets[i] ?? [], nth = g.world?.ships[i].nth ?? 0, left = fleet.length - 1 - nth;
  if (fleet.length < 2) return null;
  return (
    <span className="ships-left flex flex-none gap-1" data-left={left} role="img" aria-label={`${left} more ship${left === 1 ? '' : 's'}`}>
      {fleet.slice(1).map((_, k) => <i key={k} className={cx('size-2 rounded-full border border-(--pc)', k < left ? 'bg-(--pc)' : 'opacity-60')} />)}
    </span>);
}

// ---------------------------------------------------------------- the result

/** Which of player p's ships are gone: those before the one in the fight, and that one if it is a wreck. */
const isLost = (g: Game, p: number, k: number): boolean => {
  const { nth, alive } = g.world!.ships[p];
  return k < nth || (k === nth && !alive);
};

export function meleeResult(g: Game): Result | null {
  const w = g.world?.winner;
  if (!g.world || w == null) return null;
  if (w < 0) return { title: 'Mutual destruction', sub: 'The last ships took each other out.' };
  // (The winner's last ship may have been lost in the same moment, with more to come.)
  const left = g.world.fleets[w].filter((_, k) => !isLost(g, w, k)).length;
  const ship = g.world.ships[w];
  const sub = !ship.alive ? `${left} ship${left === 1 ? '' : 's'} left` : `${ship.cfg.name} with ${g.crewLeft[w]} crew${left > 1 ? ` and ${left - 1} more ship${left === 2 ? '' : 's'}` : ''} left`;
  return { title: w === g.you ? 'You win!' : `${g.playerName(w)} wins!`, color: g.colors[w], sub };
}

/** Everyone's ships at the end of a melee, the lost ones struck out. */
export function Fleets({ g }: GameProps) {
  const { world } = g;
  if (!g.fightCrowd || !world) return null;
  return (
    <div className="fleets flex flex-wrap justify-center gap-3 phone:gap-2">
      {world.fleets.map((fleet, p) => (
        <Panel key={p} color={g.colors[p]} className="side w-[220px] px-3 py-2 phone:w-[150px] phone:px-2 phone:py-1">
          <h3 className="m-0 mb-1 text-md wrap-anywhere text-(--pc) phone:text-xs">{p === g.you ? 'You' : g.fightNames[p] || `Player ${p + 1}`}</h3>
          <ol className="m-0 list-none p-0 text-sm leading-[1.6] phone:text-2xs">
            {fleet.map((s, k) => <li key={k} data-tip-ship={s.id} className={cx('cursor-help', isLost(g, p, k) && 'lost line-through opacity-40')}>{s.name}</li>)}
          </ol>
        </Panel>))}
    </div>);
}

/** After a melee: whom the next one waits for. */
export function rematchCrowdNote(g: Game): string {
  const o = g.online;
  if (!o) return '';
  const { crowd } = g, called = (i: number) => o.nameOf(i);
  if (o.watching) return 'Waiting for the players to start the next match...';
  if (crowd.length < 2) return 'Everyone else has left.';
  if (!o.sameAgain) return 'The players or their teams have changed for the next match.';
  const others = crowd.map((_, i) => i).filter((i) => i !== o.me && crowd[i].human);
  if (crowd[o.me]?.ready) return `Waiting for ${listed(others.filter((i) => !crowd[i].ready).map(called)) || 'the host'}...`;
  const keen = others.filter((i) => crowd[i].ready);
  return keen.length ? `${listed(keen.map(called))} want${keen.length === 1 ? 's' : ''} a rematch.` : '';
}
