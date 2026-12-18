// The menus, overlays and HUD frame, as React components.
//
// The Game (main.ts) owns all the state. Whenever it changes something the
// player can see, it calls ui.render(), which draws the whole UI again from
// that state; React works out which parts of the page actually changed. So
// there is no "build this screen" + "update this screen" pair to keep in step,
// and text is always escaped.
//
// Two things stay outside React on purpose: the HUD bars, which Game.updateHud
// writes directly every frame, and the config editor (editor.ts).

import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { keyLabel } from './input.ts';
import { teamScore } from './teams.ts';
import { roasts } from './roast.ts';
import type { Game, Online as NetSession } from './main.ts';
import type { TweakStore } from './tweaks.ts';
import type { Ability, AbilityType, Color, ShipConfig } from './types.ts';

/** What mountUi gives the game. */
export interface Ui { render(): void }

type GameProps = { g: Game };
type PlayerProps = { g: Game; i: number };

/** Sets the player's colour as the CSS variable --pc. */
const playerColor = (color: Color) => ({ '--pc': color }) as CSSProperties;

/** Joins class names, leaving out the false and empty ones. */
const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

// Looks several screens share. Plain names (`ship-card`, `sel`, `lost`...) next
// to the utilities are hooks for the tests and for Game.updateHud, not styles.
const TITLE = 'm-0 text-4xl tracking-[2px]';
const SUB = 'm-0 opacity-80';
const HINT = 'm-0 opacity-60';
const NET = 'm-0 min-h-5 text-gold';
const BIG = 'text-xl px-8 py-2.5 bg-accent border-accent-edge';
/** The pause menu's highlighted choice, picked with the keyboard. */
const SEL = 'sel outline-2 outline-offset-2 outline-[#9fc3ff]';
const PANEL = 'rounded-lg border border-line border-t-3 border-t-(--pc) bg-panel/85';
const INPUT = 'rounded-md border border-edge bg-field px-2.5 py-1.5 text-ink';
const CARD = 'ship-card flex-none rounded-md border px-2.5 py-[7px]';
const SCORE = 'rounded-[10px] bg-line px-2 text-xs';

/** A full-screen layer over the arena: the menu, pause, results, online dialog. */
function Overlay({ id, dim = 45, children }: { id: string; dim?: 45 | 55; children: ReactNode }) {
  return (
    <div id={id} className={cx('absolute inset-0 flex flex-col items-center justify-center gap-3.5 backdrop-blur-[1px]', dim === 55 ? 'bg-veil/55' : 'bg-veil/45')}>
      {children}
    </div>);
}

/** One half of a two-button switch (Duel / Team battle, Human / Computer): lit up while pressed. */
function Half({ pressed, onClick, children }: { pressed: boolean; onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return (
    <button aria-pressed={pressed} onClick={onClick}
            className="flex-1 rounded-none first:rounded-l-md last:rounded-r-md aria-pressed:border-(--pc) aria-pressed:bg-(--pc) aria-pressed:font-semibold aria-pressed:text-black">
      {children}
    </button>);
}

/** The duel picker's "Random" choice: a different ship is drawn at the start of every fight. */
export const RANDOM_SHIP = 'random';

/** Draw the UI for this game into `container`. Call render() after any change to the game's state. */
export function mountUi(container: HTMLElement, game: Game): Ui {
  const root = createRoot(container);
  // Enter on a focused button would also fire its click; the game's key handler owns Enter.
  container.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target as Element | null)?.closest?.('button')) e.preventDefault(); });
  return { render: () => flushSync(() => root.render(<App g={game} />)) };
}

/** The "could not start" screen, for when there is no game to show. */
export function renderFatal(container: HTMLElement, { message, store, onNoTweaks, onReset }: { message: string; store: TweakStore | null; onNoTweaks: () => void; onReset: () => void }): void {
  const fileHint = location.protocol === 'file:'
    ? '\n\nBrowsers block loading JSON from file:// pages. Serve it over HTTP instead: run `mise run serve` in the game\'s folder and open the URL it prints.'
    : '';
  flushSync(() => createRoot(container).render((
    <Overlay id="fatal">
      <h1 className={TITLE}>Could not start</h1>
      <pre className="max-w-[80vw] rounded-md border border-danger bg-fatal p-3.5 whitespace-pre-wrap">{message}{fileHint}</pre>
      {store && (
        <div className="flex flex-col items-center gap-2">
          <p>Your saved config tweaks may be the cause.</p>
          <button id="btn-fatal-notweaks" className={BIG} onClick={onNoTweaks}>Start without tweaks</button>
          <button id="btn-fatal-reset" onClick={onReset}>Delete all tweaks</button>
        </div>)}
    </Overlay>)));
}

// ---------------------------------------------------------------- the whole UI

function App({ g }: GameProps) {
  const ov = g.overlay;
  const hud = ov !== 'menu' && ov !== 'online' && ov !== 'tweaks';
  return (
    <>
      <Hud g={g} hidden={!hud} />
      {g.sound.status !== 'off' && <SoundToggle g={g} />}
      {ov === 'menu' && <Menu g={g} />}
      {(ov === 'pause' || g.onlinePaused) && <Pause g={g} />}
      {ov === 'over' && <Over g={g} />}
      {ov === 'between' && <Between g={g} />}
      {ov === 'online' && <Online g={g} />}
      {g.online && <NetInfo g={g} />}
      {g.netWaiting() && <div id="net-wait" className="pointer-events-none absolute top-[40%] left-1/2 -translate-x-1/2 text-2xl font-bold text-gold [text-shadow:0_0_10px_#000]">Waiting for opponent...</div>}
      {g.toastText && <div id="toast" className="absolute top-5 left-1/2 z-6 max-w-[560px] -translate-x-1/2 rounded-md border border-danger bg-toast px-3.5 py-2">{g.toastText}</div>}
      <ShipTip g={g} />
    </>
  );
}

/** Leave online play, or go back to the menu offline: what Quit means on every screen. */
const offlineOnline = <T,>(g: Game, offline: T, online: T): T => (g.online ? online : offline);

// ---------------------------------------------------------------- menu

function Menu({ g }: GameProps) {
  const { controls } = g.config;
  const team = g.mode === 'team';
  const muteKey = g.sound.status !== 'off' && controls.mute;
  const note = tweaksNote(g);
  return (
    <Overlay id="menu" dim={55}>
      <h1 className="m-0 text-4xl font-black tracking-[6px] [text-shadow:0_0_18px_#3d7bff]">KIRBY <span className="text-[#ff7a59] [text-shadow:0_0_18px_#ff5533]">MELEE</span></h1>
      <div id="mode-tabs" className="flex w-80 items-center [--pc:var(--color-gold)]">
        {([['duel', 'Duel'], ['team', 'Team battle']] as const).map(([mode, label]) => <Half key={mode} pressed={g.mode === mode} onClick={(e) => { e.currentTarget.blur(); g.setMode(mode); }}>{label}</Half>)}
        <span className="ml-2.5 text-xs whitespace-nowrap opacity-60">{controls.mode ? `${keyLabel(controls.mode)} switches` : ''}</span>
      </div>
      {/* Fixed sizes here and in the columns, so the menu doesn't jump when the mode or budget changes. */}
      <p className="m-0 h-14 w-[620px] text-center text-sm opacity-75">{team
        ? 'Each player gets a random team of ships whose balance scores fit their budget. Give a stronger player a smaller budget. The winner of each duel stays in, with the crew it has left, and faces the other team\'s next ship.'
        : 'One ship each, one fight. Each player picks a ship; the number on each ship is its balance score.'}</p>
      <div id="players" className="flex max-w-[96vw] gap-7">{g.picks.map((_, i) => <PlayerColumn key={i} g={g} i={i} />)}</div>
      <div className="flex items-center gap-3">
        <button id="btn-fight" className={BIG} onClick={() => g.startMatch()}>{offlineOnline(g, 'Fight!', 'Ready!')} <small>(Enter)</small></button>
        {!g.online && (
          <>
            <button id="btn-online" onClick={() => g.openOnline()}>Play online</button>
            <button id="btn-tweaks" onClick={() => g.openEditor()}>Tweak config</button>
          </>)}
      </div>
      {note && <p id="tweaks-note" className="m-0 text-gold opacity-90">{note}</p>}
      {g.online
        ? <p className={HINT}>Online: pick with either set of keys, then press ready. The match starts when you both are.</p>
        : <p className={cx('hint main', HINT)}>Esc pauses. <b>Tweak config</b> changes ships and rules.{muteKey && <> <b>{keyLabel(muteKey)}</b> toggles sound.</>}</p>}
    </Overlay>);
}

function tweaksNote(g: Game): string {
  const { tweaked, tweaksOff, saved } = g.tweaks;
  const o = g.online;
  if (o?.hostTweaks) return 'Playing with the host\'s config tweaks for this game.';
  if (o && o.me === 1 && g.config.game !== g.ownConfig.game) return 'Playing with the host\'s config (no tweaks).';
  if (tweaksOff && saved) return 'Your config tweaks are off for this visit.';
  if (tweaked) return `Playing with your config tweaks (${tweaked} file${tweaked === 1 ? '' : 's'}).`;
  return '';
}

const Key = ({ code }: { code: string }) => <b>{keyLabel(code)}</b>;

/** One player's column of the picker: human or computer, then a ship (duel) or a budget and team (team battle). */
function PlayerColumn({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const k = g.config.controls.players[i];
  const o = g.online;
  const mine = !o || i === o.me;
  const down = k.down ?? k.right;
  const keys = 'm-0 mb-2 text-xs';
  return (
    <section className={cx('player relative w-[380px] px-3.5 py-3', PANEL, pick.ready && 'shadow-[0_0_24px_-6px_var(--pc)]')} style={playerColor(g.colors[i])}>
      <h2 className="m-0 mb-2 text-lg text-(--pc)">Player {i + 1}<span>{!o ? '' : mine ? ' (you)' : ' (online)'}</span></h2>
      {!o && (
        <>
          <div className="mb-1.5 flex">
            <Half pressed={pick.human} onClick={() => g.setHuman(i, true)}>Human</Half>
            <Half pressed={!pick.human} onClick={() => g.setHuman(i, false)}>Computer</Half>
          </div>
          {g.mode === 'team'
            ? <p className={cx(keys, 'h-[34px] overflow-hidden opacity-80')}>Budget: <Key code={k.thrust} /> more, <Key code={down} /> less · <Key code={k.left} />/<Key code={k.right} /> new team · <Key code={k.secondary} /> human/computer · <Key code={k.primary} /> ready</p>
            : <p className={cx(keys, 'h-[34px] overflow-hidden opacity-80')}>Pick: <Key code={k.thrust} /> up, <Key code={down} /> down · <Key code={k.secondary} /> human/computer · <Key code={k.primary} /> ready</p>}
        </>)}
      <p className={cx('keys fly', keys, 'opacity-55')} style={{ visibility: pick.human && mine ? 'visible' : 'hidden' }}>
        In battle: {keyLabel(k.left)} {keyLabel(k.thrust)} {keyLabel(k.right)} fly · <Key code={k.primary} /> primary · <Key code={k.secondary} /> special
      </p>
      <div className={cx('absolute top-3 right-3.5 rounded-sm bg-(--pc) px-2.5 py-0.5 font-extrabold tracking-[2px] text-black transition-all duration-150', pick.ready ? 'scale-100 opacity-100' : 'scale-80 opacity-0')}>READY</div>
      {g.mode === 'team' ? <TeamPick g={g} i={i} /> : <ShipList g={g} i={i} />}
    </section>);
}

function ShipList({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const mine = !g.online || i === g.online.me;
  const selected = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [pick.ship]);
  return (
    <ul className="ships flex h-[46vh] flex-col gap-1.5 overflow-y-auto">
      {g.duelChoices().map((id) => {
        const sel = id === pick.ship;
        const s = id === RANDOM_SHIP ? null : g.shipById(id);
        return (
          <li key={id} ref={sel ? selected : null} data-id={id} data-tip-ship={s?.id}
              className={cx(CARD, mine && 'cursor-pointer', sel ? 'sel border-(--pc) bg-white/6 shadow-[inset_3px_0_0_var(--pc)]' : 'border-line hover:border-card-hover')}
              onClick={() => g.choose(i, id)}>
            {s ? <ShipCard s={s} /> : <RandomCard />}
          </li>);
      })}
    </ul>);
}

function TeamPick({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const n = pick.team.length;
  return (
    <div className="flex h-[46vh] min-h-0 flex-col gap-2">
      <div className="budget flex items-center gap-2">
        <button className="min-w-[34px]" title="Smaller budget" onClick={() => g.stepBudget(i, -1)}>−</button>
        <span className="val min-w-14 text-center text-3xl font-extrabold text-(--pc)">{pick.budget}</span>
        <button className="min-w-[34px]" title="Bigger budget" onClick={() => g.stepBudget(i, 1)}>+</button>
        <span className="h-8 flex-1 overflow-hidden text-xs leading-4 whitespace-nowrap opacity-70">{teamScore(pick.team, (id) => g.shipById(id))} pts spent<br />{n} ship{n === 1 ? '' : 's'}</span>
        <button title="Draw a new random team" onClick={() => g.reroll(i)}>New team</button>
      </div>
      <ol className="team-list flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {pick.team.map((id, j) => <li key={j} className={cx(CARD, 'border-line hover:border-card-hover')} data-tip-ship={id}><ShipCard s={g.ship(id)} /></li>)}
      </ol>
    </div>);
}

/** A ship's row in the duel picker and the team lists: the same card in both modes. */
function ShipCard({ s }: { s: ShipConfig }) {
  return (
    <>
      <div className="flex justify-between"><span className="name font-semibold">{s.name}{s.role && <> <Role>{s.role}</Role></>}</span><span className={SCORE} title="Balance score">{s.score}</span></div>
      <div className="text-xs opacity-70">Crew {s.crew} · Energy {s.energy.max} (+{s.energy.regenPerSecond}/s) · Turn {s.turnRate}°/s · Thrust {s.thrust}</div>
      <div className="text-xs opacity-70">{s.primary?.name ?? '-'} · {s.secondary?.name ?? '-'}</div>
    </>
  );
}

/** The duel picker's Random card, shaped like a ship card. */
function RandomCard() {
  return (
    <>
      <div className="flex justify-between"><span className="name font-semibold">Random <Role>surprise me</Role></span><span className={cx(SCORE, 'opacity-70')} title="Balance score">?</span></div>
      <div className="text-xs opacity-70">A different ship is drawn for every fight, rematches too</div>
      <div className="text-xs opacity-70">? · ?</div>
    </>
  );
}

const Role = ({ children }: { children: ReactNode }) => <span className="ml-1 text-2xs font-normal opacity-55">{children}</span>;

// ---------------------------------------------------------------- overlays

function Pause({ g }: GameProps) {
  const players = g.config.controls.players;
  const keys = (codes: (string | undefined)[]) => codes.filter((c): c is string => !!c).map(keyLabel).join(' / ');
  const up = keys(players.map((k) => k.thrust)), down = keys(players.map((k) => k.down));
  return (
    <Overlay id="pause">
      <h1 className={TITLE}>Paused</h1>
      {g.online?.lock && <p className={SUB}>{g.online.lock.pausedBy === g.online.me ? 'You paused the game.' : 'Your opponent paused the game.'} Either of you can resume.</p>}
      <button id="btn-resume" className={cx(BIG, g.pauseChoice === 0 && SEL)} onClick={() => g.togglePause()}>Resume <small>(Esc)</small></button>
      <button id="btn-quit" className={cx(g.pauseChoice === 1 && SEL)} onClick={() => g.quitMatch()}>{offlineOnline(g, 'Quit to menu', 'Leave online game')}</button>
      <p className={HINT}>{up} and {down} choose, Enter confirms.</p>
    </Overlay>);
}

function Over({ g }: GameProps) {
  const r = g.teamMatch ? teamResult(g) : duelResult(g);
  if (!r) return null;
  const o = g.online;
  const net = !o ? '' : g.picks[o.me].ready ? 'Waiting for your opponent...' : g.picks[1 - o.me].ready ? 'Your opponent wants a rematch.' : '';
  return (
    <Overlay id="over">
      <h1 className={TITLE} style={{ color: r.color }}>{r.title}</h1>
      <p className={SUB}>{r.sub}</p>
      <Roasts g={g} />
      <Teams g={g} />
      <p className={NET}>{net}</p>
      <button id="btn-rematch" className={BIG} onClick={() => g.startMatch()}>Rematch{g.mode === 'team' && ' with the same teams'} <small>(Enter)</small></button>
      <button id="btn-menu" onClick={() => g.showMenu()}>{g.mode === 'team' ? 'Change teams' : 'Change ships'} <small>(Esc)</small></button>
    </Overlay>);
}

/** The result screen's headline. */
interface Result { title: string; sub: string; color?: Color }

function duelResult(g: Game): Result | null {
  const world = g.world, w = world?.winner;
  if (!world || w == null) return null;
  if (w < 0) return { title: 'Mutual destruction', sub: 'Nobody made it home.' };
  const ship = world.ships[w];
  const title = !g.online ? `Player ${w + 1} wins!` : w === g.online.me ? 'You win!' : 'You lose';
  return { title, color: g.colors[w], sub: `${ship.cfg.name} with ${ship.crew} crew left` };
}

function teamResult(g: Game): Result | null {
  const tm = g.teamMatch;
  const w = tm?.winner;
  if (!tm || w == null) return null;
  if (w < 0) return { title: 'Both teams destroyed', sub: 'The last two ships took each other out.' };
  const title = !g.online ? `Player ${w + 1}'s team wins!` : w === g.online.me ? 'Your team wins!' : 'Your team lost';
  const left = tm.teams[w].filter((e) => !e.lost);
  const lead = left[0], more = left.length - 1, n = tm.duels.length;
  const sub = `${g.ship(lead.id).name}${lead.crew != null ? ` with ${lead.crew} crew` : ''}${more ? ` and ${more} more ship${more === 1 ? '' : 's'}` : ''} left, after ${n} duel${n === 1 ? '' : 's'}.`;
  return { title, color: g.colors[w], sub };
}

/** Between two duels of a team battle: how the last one ended and who fights next. */
function Between({ g }: GameProps) {
  const tm = g.teamMatch, o = g.online;
  if (!tm || !tm.duels.length) return null;
  const duel = tm.duels[tm.duels.length - 1];
  const names = duel.ships.map((id) => g.ship(id).name);
  const w = duel.winner;
  const next = tm.nextDuel().ids.map((id) => g.ship(id).name);
  const repaired = g.config.teams.survivorKeepsCrew === false ? ' and is repaired' : '';
  const left = Math.max(0, Math.ceil(g.betweenTimer));
  return (
    <Overlay id="between">
      {w < 0
        ? <><h1 className={TITLE}>Both ships destroyed</h1><p className={SUB}>{names[0]} and {names[1]} are gone.</p></>
        : (
          <>
            <h1 className={TITLE} style={{ color: g.colors[w] }}>{g.playerName(w)} won the duel</h1>
            <p className={SUB}>{names[w]} survives with {duel.crew[w]} crew{repaired}. {names[1 - w]} is lost.</p>
          </>)}
      <Roasts g={g} />
      <Teams g={g} />
      <p className="m-0 text-lg">Next: <b style={{ color: g.colors[0] }}>{next[0]}</b> vs <b style={{ color: g.colors[1] }}>{next[1]}</b></p>
      <p className={NET}>{!o ? '' : o.next?.me ? 'Waiting for your opponent...' : o.next?.them ? 'Your opponent is ready.' : ''}</p>
      <button id="btn-next" className={BIG} onClick={() => g.nextDuelPressed()}>Next battle <small>(Enter{o?.next?.me ? '' : `, ${left}s`})</small></button>
      <button id="btn-between-quit" onClick={() => g.quitMatch()}>{offlineOnline(g, 'Quit to menu', 'Leave online game')} <small>(Esc)</small></button>
    </Overlay>);
}

/** A joke about each ship of the duel that just ended that crashed itself to death (src/roast.ts). */
function Roasts({ g }: GameProps) {
  const lines = g.world ? roasts(g.world, g.config.game.roasts) : [];
  return <>{lines.map((line, i) => <p key={i} className="roast m-0 max-w-[560px] text-center text-gold italic">{line}</p>)}</>;
}

/** Both teams as two lists: lost ships struck out, the ship in the fight highlighted with its crew. */
function Teams({ g }: GameProps) {
  const tm = g.teamMatch;
  if (!tm) return null;
  return (
    <div className="teams flex gap-[18px]">
      {tm.teams.map((team, p) => (
        <div key={p} className={cx('side min-w-[230px] px-3 py-2', PANEL)} style={playerColor(g.colors[p])}>
          <h3 className="m-0 mb-1.5 text-md text-(--pc)">{g.online ? (p === g.online.me ? 'Your team' : 'Their team') : `Player ${p + 1}`} · {tm.remaining(p)} left</h3>
          <ol className="m-0 list-decimal pl-5 text-sm leading-[1.6]">
            {team.map((e, i) => {
              const s = g.ship(e.id);
              return (
                <li key={i} className={cx('cursor-help', e.lost ? 'lost line-through opacity-40' : i === tm.next[p] && 'font-bold text-(--pc)')} data-tip-ship={s.id}>
                  {s.name}{!e.lost && e.crew != null && <> <span className="text-xs font-normal opacity-70">{e.crew}/{s.crewMax ?? s.crew} crew</span></>}
                </li>);
            })}
          </ol>
        </div>))}
    </div>);
}

/** Host a game or join one by its room code. */
function Online({ g }: GameProps) {
  const u = g.onlineUi;
  const copy = async () => {
    try { await navigator.clipboard.writeText(u.link); g.netStatus('Link copied.'); }
    catch { document.querySelector<HTMLInputElement>('#invite-link')?.select(); }
  };
  return (
    <Overlay id="online">
      <h1 className={TITLE}>Play online</h1>
      {u.code
        ? (
          <div className="flex flex-col items-center gap-1.5">
            <p className={SUB}>Your room code</p>
            <div id="room-code" className="text-5xl font-black tracking-[12px] text-gold select-all [text-shadow:0_0_16px_#ff9a3a]">{u.code}</div>
            <p className={SUB}>Send your friend the code, or this link:</p>
            <div className="flex gap-1.5"><input id="invite-link" className={cx(INPUT, 'w-[340px] text-xs')} readOnly value={u.link} /><button id="btn-copy-link" onClick={copy}>Copy</button></div>
          </div>)
        : (
          <div className="flex flex-col items-center gap-2.5">
            <button id="btn-host" className={BIG} onClick={() => g.hostOnline()}>Host a game</button>
            <p className="m-0 mt-1.5 opacity-70">or join a friend's game</p>
            <form id="online-join" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); g.joinOnline(u.joinCode); }}>
              <input id="join-code" className={cx(INPUT, 'w-[150px] text-center tracking-[3px] uppercase')} placeholder="Room code" autoComplete="off" spellCheck="false" maxLength={12} value={u.joinCode}
                     onChange={(e) => g.setJoinCode(e.target.value)}
                     onKeyDown={(e) => e.stopPropagation() /* typing a code must not drive the ship picker behind the dialog */} />
              <button type="submit">Join</button>
            </form>
          </div>)}
      <p className={cx('m-0 min-h-5 max-w-[520px] text-center', u.error ? 'text-error' : 'opacity-85')}>{u.status}</p>
      <button id="btn-online-cancel" onClick={() => g.leaveOnline()}>Cancel <small>(Esc)</small></button>
    </Overlay>);
}

export function netInfoText(o: NetSession): string {
  const parts = [`Online${o.code ? ` · room ${o.code}` : ''}`];
  if (o.rtt != null) parts.push(`${Math.round(o.rtt)} ms`);
  if (o.lock?.resyncs) parts.push(`resynced ${o.lock.resyncs}×`);
  return parts.join(' · ');
}

function NetInfo({ g }: GameProps) {
  if (!g.online) return null;
  return <div id="net-info" className="absolute bottom-3 left-1/2 z-5 flex -translate-x-1/2 items-center gap-2 rounded-md border border-line bg-space/65 py-1 pr-1.5 pl-2.5 text-xs"><span>{netInfoText(g.online)}</span> <button id="btn-leave" className="px-2 py-0.5 text-xs" onClick={() => g.leaveOnline()}>Leave</button></div>;
}

// ---------------------------------------------------------------- HUD and sound

/**
 * The two players' HUD panels. Only the frame is drawn here: the crew and energy
 * bars and the "dead" fade change every frame, so Game.updateHud writes those
 * straight into the page and React leaves them alone.
 */
function Hud({ g, hidden }: GameProps & { hidden: boolean }) {
  const tm = g.teamMatch;
  return (
    <div id="hud" className="pointer-events-none absolute inset-x-2.5 top-2.5 flex justify-between" hidden={hidden}>
      {[0, 1].map((i) => {
        const ship = g.world?.ships[i];
        const c = g.controllers[i];
        const tag = !ship ? '' : c && 'ai' in c ? ' (CPU)' : g.online ? (i === g.online.me ? ' (you)' : ' (online)') : '';
        return (
          // Game.updateHud sets the bars' widths and labels, and adds `dead` to the panel.
          <div key={i} className={cx(`p${i} w-[260px] rounded-md border border-line bg-space/60 px-2 py-1.5 transition-opacity duration-500 [&.dead]:opacity-35`, i ? 'border-r-3 border-r-(--pc) text-right' : 'border-l-3 border-l-(--pc)')} style={playerColor(g.colors[i])}>
            <div><span className="font-bold text-(--pc)">P{i + 1}</span> <span className="ship">{ship ? `${ship.cfg.name}${tag}` : ''}</span></div>
            {(['crew', 'energy'] as const).map((bar) => (
              <div key={bar} className={cx(bar, 'relative mt-1 h-3.5 overflow-hidden rounded-[3px] bg-track text-2xs leading-3.5')}>
                <div className={cx('fill absolute inset-y-0 bg-linear-to-r transition-[width] duration-100 ease-linear', i ? 'right-0' : 'left-0', bar === 'crew' ? 'from-[#2f9e5a] to-[#5fd68a]' : 'from-[#2a5fb8] to-[#5fa8ff]')}></div>
                <span className="label relative px-1.5 [text-shadow:0_1px_2px_#000]"></span>
              </div>))}
            <div className={cx('roster mt-1 flex flex-wrap gap-[3px] text-2xs empty:hidden', i > 0 && 'justify-end')}>
              {tm?.teams[i].map((e, j) => {
                const name = g.ship(e.id).name;
                const state = e.lost ? 'lost border-line line-through opacity-35' : j === tm.next[i] ? 'border-(--pc) text-(--pc) opacity-85' : 'border-line opacity-85';
                return <span key={j} className={cx('rounded-[3px] border bg-track px-1', state)} title={name}>{shortName(name)}</span>;
              })}
            </div>
          </div>);
      })}
    </div>);
}

/** First word of a ship name, for the HUD's compact team list ("Talon Interceptor" -> "Talon"). */
const shortName = (name: string) => String(name).split(/\s+/)[0];

/** Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. */
function SoundToggle({ g }: GameProps) {
  const st = g.sound.status;
  const key = g.config.controls.mute ? keyLabel(g.config.controls.mute) : null;
  const label = st === 'muted' ? `Muted${key ? ` (${key})` : ''}` : st === 'locked' ? 'Press any key for sound' : '';
  const click = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    g.sound.unlock();
    if (g.sound.ready || g.sound.muted) g.sound.toggleMute();
  };
  return (
    <button id="sound-toggle" className={cx('absolute right-3 bottom-3 z-5 flex items-center gap-1.5 bg-space/65 px-2.5 py-[5px] text-xs', st === 'muted' && 'border-danger text-muted', st === 'locked' && 'animate-nudge text-gold')} title={st === 'muted' ? 'Sound is muted: click to unmute' : 'Click to mute'}
            onClick={click} onKeyDown={(e) => e.preventDefault() /* keys belong to the game */}>
      <svg className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true">
        <path className="fill-current" d="M4 9h4l5-4v14l-5-4H4z" />
        {st === 'muted'
          ? <path d="M16 9l6 6M22 9l-6 6" />
          : <path className={st === 'locked' ? 'opacity-35' : ''} d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />}
      </svg>
      <span>{label}</span>
    </button>);
}

// ---------------------------------------------------------------- ship stat card

/** Hovering any ship in a list shows its full stat sheet beside the list. */
function ShipTip({ g }: GameProps) {
  const [hover, setHover] = useState<{ id: string; el: HTMLElement } | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let shown: HTMLElement | null = null;
    const over = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip-ship]') ?? null;
      if (el === shown) return;
      shown = el;
      setHover(el && { id: el.dataset.tipShip ?? '', el });
    };
    // A list redraw (new team, budget change) can remove the hovered row.
    const hide = () => { shown = null; setHover(null); };
    document.addEventListener('mouseover', over);
    document.addEventListener('keydown', hide);
    document.documentElement.addEventListener('mouseleave', hide);
    return () => {
      document.removeEventListener('mouseover', over);
      document.removeEventListener('keydown', hide);
      document.documentElement.removeEventListener('mouseleave', hide);
    };
  }, []);
  // On the outer side of the player's column (left for Player 1, right for Player 2), so it
  // never covers the other team. On a narrow screen it slides over its own column instead.
  useLayoutEffect(() => {
    if (!hover || !tip.current) return;
    const { el } = hover, t = tip.current.getBoundingClientRect(), r = el.getBoundingClientRect();
    const box = (el.closest('.player, .side') ?? el).getBoundingClientRect();
    const gap = 12, vw = window.innerWidth, vh = window.innerHeight;
    const outerIsLeft = box.left + box.width / 2 < vw / 2;
    tip.current.style.left = `${outerIsLeft ? Math.max(gap, box.left - gap - t.width) : Math.min(box.right + gap, vw - gap - t.width)}px`;
    tip.current.style.top = `${Math.min(Math.max(gap, r.top + r.height / 2 - t.height / 2), vh - t.height - gap)}px`;
  }, [hover]);
  const s = hover && g.shipById(hover.id);
  if (!s) return null;
  return <div id="ship-tip" ref={tip} className="pointer-events-none fixed z-20 w-[300px] rounded-lg border border-edge bg-sheet/96 px-3 py-2.5 text-xs shadow-[0_8px_30px_rgb(0_0_0/0.6)]"><ShipSheet s={s} /></div>;
}

// What each ability type's stat sheet shows: [field, label, unit]. Zero / false values are left out.
/** Every field any ability type has, each optional: what the stat sheet reads generically. */
type AnyAbility = { [K in Ability extends infer A ? A extends A ? keyof A : never : never]?: Ability extends infer A ? A extends A ? K extends keyof A ? A[K] : never : never : never };
type StatRow<T extends AbilityType> = [field: keyof Extract<Ability, { type: T }>, label: string, unit?: string];
const ABILITY_STATS: { [T in AbilityType]: StatRow<T>[] } = {
  projectile: [['damage', 'Damage'], ['count', 'Shots'], ['speed', 'Speed'], ['lifetime', 'Lifetime', 's'], ['homing', 'Homing'], ['gravity', 'Falls in gravity'], ['pierces', 'Pierces'], ['bounces', 'Bounces']],
  beam: [['damage', 'Damage'], ['range', 'Range'], ['chargeTime', 'Charge', 's'], ['sweepArc', 'Sweep', '°'], ['pierces', 'Pierces'], ['crewStolen', 'Crew stolen'], ['energyDrain', 'Drains energy'], ['autoAim', 'Aims itself']],
  channel: [['drainPerSecond', 'Drain', '/s'], ['range', 'Range'], ['damagePerSecond', 'Damage', '/s'], ['pullForce', 'Pull'], ['drag', 'Drag']],
  shield: [['duration', 'Duration', 's']],
  blink: [['distance', 'Distance'], ['invulnerableTime', 'Invulnerable', 's'], ['pathDamage', 'Damage on the way']],
  teleport: [['spoolTime', 'Spool-up', 's'], ['destination', 'Lands']],
  rewind: [['seconds', 'Rewinds', 's'], ['invulnerableTime', 'Invulnerable', 's']],
  summon: [['drone', 'Drone'], ['count', 'Per launch'], ['maxActive', 'Max out'], ['droneCrew', 'Drone crew'], ['damage', 'Damage'], ['droneLifetime', 'Lifetime', 's'], ['crewFromShip', 'Crewed from ship']],
  buff: [['duration', 'Duration', 's'], ['thrustMultiplier', 'Thrust ×'], ['maxSpeedMultiplier', 'Top speed ×'], ['ramDamage', 'Ram damage'], ['evadeChance', 'Evade chance'], ['ignoreGravity', 'Ignores gravity'], ['zeroVelocity', 'Stops dead']],
  area: [['radius', 'Radius'], ['push', 'Push'], ['destroysEnergyProjectiles', 'Wipes energy shots'], ['subvert', 'Turns enemy shots and drones']],
  cloak: [['duration', 'Duration', 's'], ['firstShotMultiplier', 'First shot ×']],
  maneuver: [['rotate', 'Turns', '°'], ['velocity', 'Velocity']],
  transform: [['turnMultiplier', 'Turn ×'], ['thrustMultiplier', 'Thrust ×'], ['maxSpeedMultiplier', 'Top speed ×'], ['damageMultiplier', 'Damage ×']],
  improbability: [],
};

const STATUS_WORDS: Record<string, string> = { invert: 'Swaps their left/right', freeze: 'Locks their helm', shutdown: 'Shuts them down' };
const IMPROBABLE_WORDS: Record<string, string> = { swap: 'swap places', petunias: 'turn shots to petunias', whale: 'summon a whale', tea: 'refill (tea)', spin: 'spin them round', jump: 'jump away' };

const fmt = (v: unknown, unit = '') => (v === true ? 'yes' : `${typeof v === 'number' ? +v.toFixed(2) : v}${unit}`);
/** A plain value for the sheet. Settings that are objects get their own words in extraRows instead. */
const isPlain = (v: unknown) => v === null || typeof v !== 'object';
const Stat = ({ label, v, unit }: { label: string; v: unknown; unit?: string }) => <div className="flex justify-between border-b border-rule leading-[18px]"><span className="opacity-65">{label}</span><b>{fmt(v, unit)}</b></div>;
const STATS = 'grid grid-cols-2 gap-x-3.5';

/** Which way a volley goes instead of straight ahead: [90, -90] are broadsides, [180] fires backwards. */
function sidesWords(sides: number[]): string {
  const named: Record<string, string> = { 90: 'left', '-90': 'right', 180: 'backwards', '-180': 'backwards' };
  const words = sides.map((a) => named[a] ?? `${a}°`);
  return sides.length === 2 && words.includes('left') && words.includes('right') ? 'broadsides' : words.join(', ');
}

/** Ability settings that are objects, written out in words: [label, value, unit]. */
function extraRows(ability: Ability): [label: string, value: unknown, unit?: string][] {
  const rows: [string, unknown, string?][] = [];
  const ab = ability as AnyAbility;
  if (ab.homing && typeof ab.homing === 'object') rows.push(['Homing', `turns ${ab.homing.turnRate}°/s`]);
  if (ab.sides) rows.push(['Fires', sidesWords(ab.sides)]);
  if (ab.burst) rows.push(['Bursts into', `${ab.burst.count} × ${ab.burst.damage} dmg`]);
  if (ab.well) rows.push(['Gravity well', `${ab.well.radius} wide for ${ab.well.duration}s`]);
  if (ab.tether) rows.push(['Grapples for', ab.tether.duration, 's']);
  if (ab.status) rows.push([STATUS_WORDS[ab.status.kind] ?? ab.status.kind, ab.status.duration, 's']);
  if (ab.corrode) rows.push(['Corrodes', `${ab.corrode.ticks} × ${ab.corrode.damage}`]);
  if (ab.explode) rows.push(['Blast', `${ab.explode.damage} dmg, ${ab.explode.radius} wide${ab.explode.hurtsOwner ? ', hurts you too' : ''}`]);
  if (ab.explode?.chain) rows.push(['Rocks in it', 'blow up too']);
  if (ab.spawnAt === 'enemy') rows.push(['Beamed in within', ab.range]);
  if (ab.zone) rows.push(['Leaves a storm', `${ab.zone.damagePerSecond}/s for ${ab.zone.duration}s`]);
  if (ab.orbit) rows.push(['Circles until', `enemy within ${ab.orbit.strikeRange}`]);
  if (ab.returns) rows.push(['Comes back', `refunds ${ab.returns.refund}`]);
  if (ab.holdCharge) rows.push(['Hold to charge', `up to ×${ab.holdCharge.maxMultiplier} in ${ab.holdCharge.maxTime}s`]);
  if (ab.chain) rows.push(['Arcs on', `${ab.chain.jumps} times`]);
  if (ab.trail) rows.push(['Wall', `${ab.trail.damage} dmg, lasts ${ab.trail.duration}s`]);
  if (ability.type === 'summon' && ability.crewPerSecond && ability.drone === 'boarder') rows.push(['Boarders kill', ability.crewPerSecond, '/s']);
  if (ability.type === 'transform') rows.push(['Modes', ability.modes.join(' / ')]);
  if (ability.type === 'improbability') rows.push(['Might', ability.effects.map((e) => IMPROBABLE_WORDS[e.kind] ?? e.kind).join(', ')]);
  return rows;
}

function AbilitySheet({ slot, ab }: { slot: string; ab: Ability | undefined }) {
  if (!ab) return null;
  const fields = ab as AnyAbility;
  const value = (k: PropertyKey) => fields[k as keyof AnyAbility];
  const rows = ((ABILITY_STATS[ab.type] ?? []) as StatRow<AbilityType>[]).filter(([k]) => {
    const v = value(k);
    return isPlain(v) && !(v === undefined || v === false || v === 0 || (String(k).endsWith('Multiplier') && v === 1));
  });
  return (
    <>
      <h4 className="mt-2 mb-0.5 text-xs text-gold">{slot}: {ab.name ?? ab.type} <small className="font-normal text-ink opacity-50">{ab.type}</small></h4>
      <div className={STATS}>
        <Stat label="Energy" v={ab.energyCost} />
        {rows.map(([k, label, unit]) => <Stat key={String(k)} label={label} v={value(k)} unit={unit} />)}
        {extraRows(ab).map(([label, v, unit]) => <Stat key={label} label={label} v={v} unit={unit} />)}
      </div>
    </>
  );
}

/** The full stat sheet of a ship. */
function ShipSheet({ s }: { s: ShipConfig }) {
  return (
    <>
      <h3 className="m-0 flex items-center justify-between text-md">{s.name} <span className={cx(SCORE, 'font-semibold')}>{s.score}</span></h3>
      <p className="mt-0.5 opacity-60">{[s.role, s.inspiration].filter(Boolean).join(' · ')}</p>
      {s.description && <p className="mt-1.5 opacity-85">{s.description}</p>}
      <div className={cx(STATS, 'mt-1.5')}>
        <Stat label="Crew" v={s.crewMax ?? s.crew} /><Stat label="Energy" v={s.energy.max} />
        <Stat label="Regen" v={s.energy.regenPerSecond} unit="/s" /><Stat label="Turn" v={s.turnRate} unit="°/s" />
        <Stat label="Thrust" v={s.thrust} /><Stat label="Top speed" v={s.maxSpeed} />
        <Stat label="Mass" v={s.mass} /><Stat label="Size" v={s.radius} />
      </div>
      <AbilitySheet slot="Primary" ab={s.primary} />
      <AbilitySheet slot="Special" ab={s.secondary} />
    </>
  );
}
