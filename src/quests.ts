// The campaign's quests: short jobs that a call for help on the map leads to, each a card in config/campaign.json
// (quests.list) of up to three steps. Here is what becomes of the cards the player has taken on, which are in the
// campaign's state; `Campaign` (src/campaign.ts) has the map, the fleet and the battles, and asks here.
//
// A step is one of four kinds: `go` to a hex, which is over on arrival; `fight`, `lend` a ship or `choose` an ending, all
// at the hex where the quest is. After the last step comes what the card `gives`. To add a kind: `CampaignStep`
// (src/types.ts), what begins and ends it here, and its button in `questActions` (src/campaign-words.ts).

import { hexDistance, sameHex, type Hex } from './hex.ts';
import type { Campaign, FleetShip, Outcome, Place } from './campaign.ts';
import type { CampaignGift, CampaignQuest, CampaignStep } from './types.ts';

/** A quest that somebody calls for. */
export interface Call {
  /** Which of the config's quests it is. */
  id: string;
  /** The ship (id) that it is about. */
  ship?: string;
  /** The place that it is about. */
  target?: Hex;
}

/** A quest that the player has taken on. */
export interface QuestState extends Call {
  /** Which of its steps is next. */
  step: number;
  /** Where that step is done. */
  at: Hex;
  /** The last turn for it. */
  until: number;
  /** The crew that this ship has, if it isn't all. */
  crew?: number;
  /** The ships (ids) to beat in the step that is next. */
  guards?: string[];
  /** The ship that is lent, and the turn in which it comes back. */
  lent?: FleetShip & { back: number };
}

/** What became of a quest, for the player to read. */
export interface QuestNews { id: string; how: 'done' | 'failed' | 'off'; /** The ship (id) that is back from it. */ back?: string; /** The ship (id) that it was about. */ ship?: string }

/** Sets the draws of quests apart from the campaign's others. */
const QUEST_SEED = 0x5e7;

export const cardOf = (c: Campaign, id: string): CampaignQuest => c.rules.quests.list.find((q) => q.id === id)!;
/** The step that is next. */
export const stepOf = (c: Campaign, q: QuestState): CampaignStep => cardOf(c, q.id).steps[q.step];
export const questsOf = (c: Campaign): readonly QuestState[] => c.state.quests ?? [];
/** The player has as many quests as they may. */
export const handsFull = (c: Campaign): boolean => questsOf(c).length >= c.rules.quests.carried;
/** The quests that something can be done for where the ark is now. */
export const questsHere = (c: Campaign): QuestState[] => questsOf(c).filter((q) => !q.lent && !stepOf(c, q).go && sameHex(q.at, c.state.ark));

/** The place that a quest can weaken: the nearest that could be held and still has guards. */
function targetOf(c: Campaign): Place | undefined {
  const { ark, places } = c.state;
  return places.filter((p) => !p.held && !p.weak && c.kindOf(p).options.some((o, i) => o.holds && p.guards[i].length)).sort((a, b) => hexDistance(a, ark) - hexDistance(b, ark))[0];
}

const gifts = ({ steps, gives }: CampaignQuest): CampaignGift[] => [gives ?? {}, ...steps.flatMap((s) => s.choose?.map((e) => e.gives) ?? [])];

/** Could this quest be taken on now, as far as what it is about goes? */
function makesSense(c: Campaign, card: CampaignQuest): boolean {
  const { ship, steps } = card;
  if (ship === undefined && (gifts(card).some((g) => g.ship || g.blueprint) || steps.some((s) => s.fight?.ship || s.fight?.fly === 'ship'))) return false;
  if (steps.some((s) => [s.go, s.fight, s.lend, s.choose].filter(Boolean).length !== 1)) return false;
  const about = ship === undefined || (ship === 'lost' ? !!c.state.wrecked?.length : ship === 'new' ? c.newShips(card.score).length > 0 : c.newShips().some((s) => s.id === ship));
  return about && (!gifts(card).some((g) => g.weakens) || !!targetOf(c));
}

/** The quest that a call the ark has just come to is about: one that nobody has called for yet. Undefined if there is none left. */
export function drawQuest(c: Campaign): Call | undefined {
  const { state, rules } = c, used = [...(state.called ?? []), ...state.places.map((p) => p.quest?.id)];
  const card = c.shuffle(rules.quests.list.filter((q) => !used.includes(q.id) && makesSense(c, q)), QUEST_SEED)[0];
  if (!card) return undefined;
  const ship = card.ship === 'lost' ? state.wrecked!.at(-1) : card.ship === 'new' ? c.shuffle(c.newShips(card.score), QUEST_SEED)[0].id : card.ship;
  const target = gifts(card).some((g) => g.weakens) ? targetOf(c) : undefined;
  return { id: card.id, ...(ship ? { ship } : {}), ...(target ? { target: { row: target.row, col: target.col } } : {}) };
}

/** Take on the quest that is called for at a hex. */
export function takeOn(c: Campaign, call: Call, { row, col }: Hex): void {
  const { state } = c, card = cardOf(c, call.id), q: QuestState = { ...call, step: 0, at: { row, col }, until: state.turn + card.turns };
  (state.called ??= []).push(call.id);
  if (card.ship === 'lost') state.wrecked = state.wrecked!.filter((id) => id !== call.ship);
  if (q.target) c.uncover(q.target);
  (state.quests ??= []).push(q);
  begin(c, q);
}

/** Get the step ready that is next. */
function begin(c: Campaign, q: QuestState): void {
  const { go, fight } = stepOf(c, q);
  if (go) {
    const [least, most] = go.distance, off = (h: Hex) => { const n = hexDistance(h, c.state.ark); return Math.max(0, least - n, n - most); };
    const free = c.shuffle(c.freeHexes.filter((h) => !questsOf(c).some((other) => sameHex(other.at, h))), QUEST_SEED);
    q.at = free.sort((a, b) => off(a) - off(b))[0] ?? q.at;
  }
  if (fight) q.guards = c.drawGuards(fight.guards, QUEST_SEED);
}

/** The step is done: on to the next, or to the end. Returns what the whole quest gave if that was the last. */
export function advance(c: Campaign, q: QuestState, gives?: CampaignGift): Outcome | null {
  delete q.guards;
  if (!gives && ++q.step < cardOf(c, q.id).steps.length) { begin(c, q); return null; }
  end(c, q);
  const gift = gives ?? cardOf(c, q.id).gives ?? {}, target = q.target && c.placeAt(q.target), weakens = target && !target.held && gift.weakens;
  if (weakens) target.weak = weakens;
  if (gift.ship && q.ship) c.state.fleet.push({ id: q.ship, crew: q.crew ?? c.builtOf(q.ship).crew });
  return {
    ...c.give(gift, gift.blueprint && q.ship ? [q.ship] : [], gift.blueprint ? 1 : 0), lost: [], quests: [{ id: q.id, how: 'done' }],
    ...(gift.ship && q.ship ? { joined: [q.ship] } : {}), ...(weakens ? { weakened: target.name } : {}),
  };
}

const end = (c: Campaign, q: QuestState): void => { c.state.quests = questsOf(c).filter((other) => other !== q); };

/** A quest is over without its end. A ship that is lent comes back. */
export function fail(c: Campaign, q: QuestState, how: 'failed' | 'off' = 'failed'): QuestNews {
  end(c, q);
  return { id: q.id, how, ...(q.ship ? { ship: q.ship } : {}), ...comeBack(c, q) };
}

function comeBack(c: Campaign, q: QuestState): { back?: string } {
  if (!q.lent) return {};
  const { id, crew } = q.lent;
  delete q.lent;
  c.state.fleet.push({ id, crew });
  return { back: id };
}

/** The ark has come to a hex: that is the end of a quest's step to go there. Returns what came of it, if a quest ended with that. */
export function arrive(c: Campaign): Outcome | null {
  return questsOf(c).filter((q) => stepOf(c, q).go && sameHex(q.at, c.state.ark)).map((q) => advance(c, q)).reduce(both, null);
}

/** A turn has begun: ships that were lent come back, and quests whose time is up are over. */
export function nextTurn(c: Campaign): Outcome | null {
  const { turn } = c.state;
  return questsOf(c).map((q): Outcome | null => {
    if (q.lent) {
      if (turn < q.lent.back) return null;
      const back = comeBack(c, q), came = advance(c, q);
      return came ? { ...came, quests: [{ ...came.quests![0], ...back }] } : { ...nothing(), quests: [] };
    }
    return turn > q.until ? { ...nothing(), quests: [fail(c, q)] } : null;
  }).reduce(both, null);
}

/** Can a ship be lent? Not the last one. */
export const mayLend = (c: Campaign): boolean => c.state.fleet.length > 1;

/** Lend a ship of this kind (id) to a quest that is where the ark is. */
export function lend(c: Campaign, q: QuestState, id: string): boolean {
  const { lend: turns } = stepOf(c, q), { state } = c, ship = [...state.fleet].reverse().find((s) => s.id === id);
  if (!c.canDoQuests || !questsHere(c).includes(q) || !turns || !ship || !mayLend(c)) return false;
  state.fleet = state.fleet.filter((s) => s !== ship);
  q.lent = { ...ship, back: state.turn + turns };
  return true;
}

/** Choose how a quest ends. */
export function choose(c: Campaign, q: QuestState, ending: number): Outcome | null {
  const { choose: endings } = stepOf(c, q);
  return c.canDoQuests && questsHere(c).includes(q) && endings?.[ending] ? advance(c, q, endings[ending].gives) : null;
}

/** Can the battle of a quest begin now? */
export function mayFight(c: Campaign, q: QuestState): boolean {
  const { fight } = stepOf(c, q);
  return c.canDoQuests && !c.state.acted && questsHere(c).includes(q) && !!fight && (fight.fly === 'ship' || c.state.fleet.length > 0);
}

export const nothing = (): Outcome => ({ metal: 0, crew: 0, blueprints: [], lost: [] });

/** Two things that came of one step, as one. */
export function both(a: Outcome | null, b: Outcome | null): Outcome | null {
  if (!a || !b) return a ?? b;
  const lists = ['scanned', 'joined', 'quests'] as const;
  return {
    ...a, ...b, metal: a.metal + b.metal, crew: a.crew + b.crew, blueprints: [...a.blueprints, ...b.blueprints], lost: [...a.lost, ...b.lost],
    ...Object.fromEntries(lists.flatMap((k) => (a[k] || b[k] ? [[k, [...a[k] ?? [], ...b[k] ?? []]]] : []))),
  };
}

/** Is this a call that a campaign with these rules could have? */
export const callFits = ({ id, ship, target }: Call, list: readonly CampaignQuest[], { onMap, shipIds }: Checks): boolean => {
  const card = list.find((one) => one.id === id);
  return !!card && !!card.ship === (ship !== undefined) && shipIds(ship === undefined ? [] : [ship]) && (!target || onMap(target));
};

/** What `fits` (src/campaign.ts) checks things by. */
interface Checks { count: (n: unknown) => boolean; amount: (n: unknown) => boolean; onMap: (h: Hex) => boolean; shipIds: (ids: string[]) => boolean }

/** Are these quests that a campaign with these rules could have? May throw if they are nothing like quests. */
export function questsFit(quests: readonly QuestState[], list: readonly CampaignQuest[], is: Checks): boolean {
  const { count, amount, onMap, shipIds } = is;
  return new Set(quests.map((q) => q.id)).size === quests.length && quests.every((q) => {
    const step = list.find((one) => one.id === q.id)?.steps[q.step];
    return !!step && callFits(q, list, is) && count(q.step) && onMap(q.at) && count(q.until) && shipIds(q.guards ?? [])
      && (q.crew === undefined || (amount(q.crew) && q.crew > 0)) && !!step.fight === !!q.guards
      && (!q.lent || (!!step.lend && shipIds([q.lent.id]) && amount(q.lent.crew) && q.lent.crew > 0 && count(q.lent.back)));
  });
}

/** One of a quest's texts, with the names in it. */
export function questText(c: Campaign, { ship, target }: Call, text: string): string {
  return text.replaceAll('{ship}', c.ships.find((s) => s.id === ship)?.name ?? 'ship').replaceAll('{place}', (target && c.placeAt(target)?.name) ?? 'the planet');
}
