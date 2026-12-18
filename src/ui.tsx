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
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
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
    <div id="fatal" className="overlay small">
      <h1>Could not start</h1>
      <pre>{message}{fileHint}</pre>
      {store && (
        <div className="tweaks">
          <p>Your saved config tweaks may be the cause.</p>
          <button id="btn-fatal-notweaks" className="big" onClick={onNoTweaks}>Start without tweaks</button>
          <button id="btn-fatal-reset" onClick={onReset}>Delete all tweaks</button>
        </div>)}
    </div>)));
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
      {g.netWaiting() && <div id="net-wait">Waiting for opponent...</div>}
      {g.toastText && <div id="toast">{g.toastText}</div>}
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
    <div id="menu" className="overlay">
      <h1 className="logo">KIRBY <span>MELEE</span></h1>
      <div id="mode-tabs" className="toggle">
        {([['duel', 'Duel'], ['team', 'Team battle']] as const).map(([mode, label]) => <button key={mode} className={g.mode === mode ? 'sel' : ''} onClick={(e) => { e.currentTarget.blur(); g.setMode(mode); }}>{label}</button>)}
        <span className="key">{controls.mode ? `${keyLabel(controls.mode)} switches` : ''}</span>
      </div>
      <p className="hint mode-hint">{team
        ? 'Each player gets a random team of ships whose balance scores fit their budget. Give a stronger player a smaller budget. The winner of each duel stays in, with the crew it has left, and faces the other team\'s next ship.'
        : 'One ship each, one fight. Each player picks a ship; the number on each ship is its balance score.'}</p>
      <div id="players">{g.picks.map((_, i) => <PlayerColumn key={i} g={g} i={i} />)}</div>
      <div className="actions">
        <button id="btn-fight" className="big" onClick={() => g.startMatch()}>{offlineOnline(g, 'Fight!', 'Ready!')} <small>(Enter)</small></button>
        {!g.online && (
          <>
            <button id="btn-online" onClick={() => g.openOnline()}>Play online</button>
            <button id="btn-tweaks" onClick={() => g.openEditor()}>Tweak config</button>
          </>)}
      </div>
      {note && <p id="tweaks-note" className="hint">{note}</p>}
      {g.online
        ? <p className="hint">Online: pick with either set of keys, then press ready. The match starts when you both are.</p>
        : <p className="hint main">Esc pauses. <b>Tweak config</b> changes ships and rules.{muteKey && <> <b>{keyLabel(muteKey)}</b> toggles sound.</>}</p>}
    </div>);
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
  const cls = ['player', !mine && 'remote', pick.ready && 'is-ready'].filter(Boolean).join(' ');
  return (
    <section className={cls} style={playerColor(g.colors[i])}>
      <h2>Player {i + 1}<span className="who">{!o ? '' : mine ? ' (you)' : ' (online)'}</span></h2>
      {!o && (
        <>
          <div className="toggle">
            <button className={pick.human ? 'sel' : ''} onClick={() => g.setHuman(i, true)}>Human</button>
            <button className={pick.human ? '' : 'sel'} onClick={() => g.setHuman(i, false)}>Computer</button>
          </div>
          {g.mode === 'team'
            ? <p className="keys">Budget: <Key code={k.thrust} /> more, <Key code={down} /> less · <Key code={k.left} />/<Key code={k.right} /> new team · <Key code={k.secondary} /> human/computer · <Key code={k.primary} /> ready</p>
            : <p className="keys">Pick: <Key code={k.thrust} /> up, <Key code={down} /> down · <Key code={k.secondary} /> human/computer · <Key code={k.primary} /> ready</p>}
        </>)}
      <p className="keys fly" style={{ visibility: pick.human && mine ? 'visible' : 'hidden' }}>
        In battle: {keyLabel(k.left)} {keyLabel(k.thrust)} {keyLabel(k.right)} fly · <Key code={k.primary} /> primary · <Key code={k.secondary} /> special
      </p>
      <div className="ready">READY</div>
      {g.mode === 'team' ? <TeamPick g={g} i={i} /> : <ShipList g={g} i={i} />}
    </section>);
}

function ShipList({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const selected = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [pick.ship]);
  return (
    <ul className="ships">
      {g.duelChoices().map((id) => {
        const sel = id === pick.ship;
        const s = id === RANDOM_SHIP ? null : g.shipById(id);
        return (
          <li key={id} ref={sel ? selected : null} data-id={id} data-tip-ship={s?.id}
              className={['ship-card', !s && 'random', sel && 'sel'].filter(Boolean).join(' ')}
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
    <div className="team-pick">
      <div className="budget">
        <button title="Smaller budget" onClick={() => g.stepBudget(i, -1)}>−</button>
        <span className="val">{pick.budget}</span>
        <button title="Bigger budget" onClick={() => g.stepBudget(i, 1)}>+</button>
        <span className="pts">{teamScore(pick.team, (id) => g.shipById(id))} pts spent<br />{n} ship{n === 1 ? '' : 's'}</span>
        <button className="reroll" title="Draw a new random team" onClick={() => g.reroll(i)}>New team</button>
      </div>
      <ol className="team-list">
        {pick.team.map((id, j) => <li key={j} className="ship-card" data-tip-ship={id}><ShipCard s={g.ship(id)} /></li>)}
      </ol>
    </div>);
}

/** A ship's row in the duel picker and the team lists: the same card in both modes. */
function ShipCard({ s }: { s: ShipConfig }) {
  return (
    <>
      <div className="row"><span className="name">{s.name}{s.role && <> <span className="role">{s.role}</span></>}</span><span className="score" title="Balance score">{s.score}</span></div>
      <div className="stats">Crew {s.crew} · Energy {s.energy.max} (+{s.energy.regenPerSecond}/s) · Turn {s.turnRate}°/s · Thrust {s.thrust}</div>
      <div className="abilities">{s.primary?.name ?? '-'} · {s.secondary?.name ?? '-'}</div>
    </>
  );
}

/** The duel picker's Random card, shaped like a ship card. */
function RandomCard() {
  return (
    <>
      <div className="row"><span className="name">Random <span className="role">surprise me</span></span><span className="score" title="Balance score">?</span></div>
      <div className="stats">A different ship is drawn for every fight, rematches too</div>
      <div className="abilities">? · ?</div>
    </>
  );
}

// ---------------------------------------------------------------- overlays

function Pause({ g }: GameProps) {
  const players = g.config.controls.players;
  const keys = (codes: (string | undefined)[]) => codes.filter((c): c is string => !!c).map(keyLabel).join(' / ');
  const up = keys(players.map((k) => k.thrust)), down = keys(players.map((k) => k.down));
  return (
    <div id="pause" className="overlay small">
      <h1>Paused</h1>
      {g.online?.lock && <p className="sub">{g.online.lock.pausedBy === g.online.me ? 'You paused the game.' : 'Your opponent paused the game.'} Either of you can resume.</p>}
      <button id="btn-resume" className={g.pauseChoice === 0 ? 'big sel' : 'big'} onClick={() => g.togglePause()}>Resume <small>(Esc)</small></button>
      <button id="btn-quit" className={g.pauseChoice === 1 ? 'sel' : undefined} onClick={() => g.quitMatch()}>{offlineOnline(g, 'Quit to menu', 'Leave online game')}</button>
      <p className="hint">{up} and {down} choose, Enter confirms.</p>
    </div>);
}

function Over({ g }: GameProps) {
  const r = g.teamMatch ? teamResult(g) : duelResult(g);
  if (!r) return null;
  const o = g.online;
  const net = !o ? '' : g.picks[o.me].ready ? 'Waiting for your opponent...' : g.picks[1 - o.me].ready ? 'Your opponent wants a rematch.' : '';
  return (
    <div id="over" className="overlay small">
      <h1 style={{ color: r.color }}>{r.title}</h1>
      <p className="sub">{r.sub}</p>
      <Roasts g={g} />
      <Teams g={g} />
      <p className="net">{net}</p>
      <button id="btn-rematch" className="big" onClick={() => g.startMatch()}>Rematch{g.mode === 'team' && ' with the same teams'} <small>(Enter)</small></button>
      <button id="btn-menu" onClick={() => g.showMenu()}>{g.mode === 'team' ? 'Change teams' : 'Change ships'} <small>(Esc)</small></button>
    </div>);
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
    <div id="between" className="overlay small">
      {w < 0
        ? <><h1>Both ships destroyed</h1><p className="sub">{names[0]} and {names[1]} are gone.</p></>
        : (
          <>
            <h1 style={{ color: g.colors[w] }}>{g.playerName(w)} won the duel</h1>
            <p className="sub">{names[w]} survives with {duel.crew[w]} crew{repaired}. {names[1 - w]} is lost.</p>
          </>)}
      <Roasts g={g} />
      <Teams g={g} />
      <p className="next">Next: <b style={{ color: g.colors[0] }}>{next[0]}</b> vs <b style={{ color: g.colors[1] }}>{next[1]}</b></p>
      <p className="net">{!o ? '' : o.next?.me ? 'Waiting for your opponent...' : o.next?.them ? 'Your opponent is ready.' : ''}</p>
      <button id="btn-next" className="big" onClick={() => g.nextDuelPressed()}>Next battle <small>(Enter{o?.next?.me ? '' : `, ${left}s`})</small></button>
      <button id="btn-between-quit" onClick={() => g.quitMatch()}>{offlineOnline(g, 'Quit to menu', 'Leave online game')} <small>(Esc)</small></button>
    </div>);
}

/** A joke about each ship of the duel that just ended that crashed itself to death (src/roast.ts). */
function Roasts({ g }: GameProps) {
  const lines = g.world ? roasts(g.world, g.config.game.roasts) : [];
  return <>{lines.map((line, i) => <p key={i} className="roast">{line}</p>)}</>;
}

/** Both teams as two lists: lost ships struck out, the ship in the fight highlighted with its crew. */
function Teams({ g }: GameProps) {
  const tm = g.teamMatch;
  if (!tm) return null;
  return (
    <div className="teams">
      {tm.teams.map((team, p) => (
        <div key={p} className="side" style={playerColor(g.colors[p])}>
          <h3>{g.online ? (p === g.online.me ? 'Your team' : 'Their team') : `Player ${p + 1}`} · {tm.remaining(p)} left</h3>
          <ol>
            {team.map((e, i) => {
              const s = g.ship(e.id);
              return (
                <li key={i} className={e.lost ? 'lost' : i === tm.next[p] ? 'current' : ''} data-tip-ship={s.id}>
                  {s.name}{!e.lost && e.crew != null && <> <span className="crew">{e.crew}/{s.crewMax ?? s.crew} crew</span></>}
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
    <div id="online" className="overlay small">
      <h1>Play online</h1>
      {u.code
        ? (
          <div className="hosting">
            <p>Your room code</p>
            <div id="room-code">{u.code}</div>
            <p>Send your friend the code, or this link:</p>
            <div className="link"><input id="invite-link" readOnly value={u.link} /><button id="btn-copy-link" onClick={copy}>Copy</button></div>
          </div>)
        : (
          <div className="choose">
            <button id="btn-host" className="big" onClick={() => g.hostOnline()}>Host a game</button>
            <p className="or">or join a friend's game</p>
            <form id="online-join" onSubmit={(e) => { e.preventDefault(); g.joinOnline(u.joinCode); }}>
              <input id="join-code" placeholder="Room code" autoComplete="off" spellCheck="false" maxLength={12} value={u.joinCode}
                     onChange={(e) => g.setJoinCode(e.target.value)}
                     onKeyDown={(e) => e.stopPropagation() /* typing a code must not drive the ship picker behind the dialog */} />
              <button type="submit">Join</button>
            </form>
          </div>)}
      <p className={u.error ? 'status error' : 'status'}>{u.status}</p>
      <button id="btn-online-cancel" onClick={() => g.leaveOnline()}>Cancel <small>(Esc)</small></button>
    </div>);
}

export function netInfoText(o: NetSession): string {
  const parts = [`Online${o.code ? ` · room ${o.code}` : ''}`];
  if (o.rtt != null) parts.push(`${Math.round(o.rtt)} ms`);
  if (o.lock?.resyncs) parts.push(`resynced ${o.lock.resyncs}×`);
  return parts.join(' · ');
}

function NetInfo({ g }: GameProps) {
  if (!g.online) return null;
  return <div id="net-info"><span className="text">{netInfoText(g.online)}</span> <button id="btn-leave" onClick={() => g.leaveOnline()}>Leave</button></div>;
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
    <div id="hud" hidden={hidden}>
      {[0, 1].map((i) => {
        const ship = g.world?.ships[i];
        const c = g.controllers[i];
        const tag = !ship ? '' : c && 'ai' in c ? ' (CPU)' : g.online ? (i === g.online.me ? ' (you)' : ' (online)') : '';
        return (
          <div key={i} className={`panel p${i}`} style={playerColor(g.colors[i])}>
            <div className="title"><span className="who">P{i + 1}</span> <span className="ship">{ship ? `${ship.cfg.name}${tag}` : ''}</span></div>
            <div className="bar crew"><div className="fill"></div><span className="label"></span></div>
            <div className="bar energy"><div className="fill"></div><span className="label"></span></div>
            <div className="roster">
              {tm?.teams[i].map((e, j) => {
                const name = g.ship(e.id).name;
                return <span key={j} className={e.lost ? 'lost' : j === tm.next[i] ? 'current' : ''} title={name}>{shortName(name)}</span>;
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
    <button id="sound-toggle" className={st} title={st === 'muted' ? 'Sound is muted: click to unmute' : 'Click to mute'}
            onClick={click} onKeyDown={(e) => e.preventDefault() /* keys belong to the game */}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path className="spk" d="M4 9h4l5-4v14l-5-4H4z" /><path className="on" d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" /><path className="off" d="M16 9l6 6M22 9l-6 6" /></svg>
      <span className="label">{label}</span>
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
  return <div id="ship-tip" ref={tip}><ShipSheet s={s} /></div>;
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
const Stat = ({ label, v, unit }: { label: string; v: unknown; unit?: string }) => <div><span>{label}</span><b>{fmt(v, unit)}</b></div>;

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
      <h4>{slot}: {ab.name ?? ab.type} <small>{ab.type}</small></h4>
      <div className="grid">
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
      <h3>{s.name} <span className="score">{s.score}</span></h3>
      <p className="role">{[s.role, s.inspiration].filter(Boolean).join(' · ')}</p>
      {s.description && <p className="desc">{s.description}</p>}
      <div className="grid">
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
