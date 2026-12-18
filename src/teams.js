// Team battles: each player gets a random team of ships that fits their
// budget (the sum of the ships' balance scores), and the teams fight one duel
// at a time. The winner of a duel stays in, keeping the damage it took, and
// faces the next ship of the other team until one team has no ships left.
//
// Pure JavaScript with no DOM, so the tests and tools run it in Node.

/**
 * A random team whose scores add up to at most `budget`.
 * Ships are drawn one at a time, at random from those that still fit, until
 * none fits (with `allowDuplicates`, a repeat must be more than `duplicateGap`
 * places after the last copy of that ship). `rules.drawAttempts` teams are drawn and the one that uses the
 * most of the budget is kept, so a budget is rarely left half spent.
 * The order of the result is the order the ships fight in.
 *
 * @param {object[]} ships   ship configs to draw from (each has id and score)
 * @param {number} budget
 * @param {object} rules     config/teams.json
 * @param {() => number} rng returns [0, 1)
 * @returns {string[]} ship ids
 */
export function drawTeam(ships, budget, rules, rng = Math.random) {
  const attempts = Math.max(1, rules.drawAttempts ?? 1);
  let best = null, bestTotal = -1;
  for (let a = 0; a < attempts; a++) {
    let pool = ships.slice();
    const team = [];
    let left = budget, total = 0;
    for (;;) {
      // With duplicates allowed, a ship can't come back until `duplicateGap` other ships have fought.
      const recent = new Set(team.slice(Math.max(0, team.length - (rules.duplicateGap ?? 0))));
      const fits = pool.filter((s) => s.score <= left && !recent.has(s.id));
      if (!fits.length) break;
      const s = fits[Math.floor(rng() * fits.length)];
      team.push(s.id);
      left -= s.score;
      total += s.score;
      if (!rules.allowDuplicates) pool = pool.filter((x) => x !== s);
    }
    if (total > bestTotal) { best = team; bestTotal = total; }
  }
  // A budget below the cheapest ship still gets one ship: a team can't be empty.
  if (!best.length && ships.length) best = [ships.reduce((a, b) => (b.score < a.score ? b : a)).id];
  return best;
}

/** Sum of the scores of a team of ship ids. */
export function teamScore(team, shipById) {
  return team.reduce((sum, id) => sum + (shipById(id)?.score ?? 0), 0);
}

/**
 * The state of a team battle between two teams: who has fought, who is lost,
 * and how much crew the ship that is still in carries into its next duel.
 */
export class TeamMatch {
  /**
   * @param {string[][]} teams  two lists of ship ids, in fighting order
   * @param {object} rules      config/teams.json
   */
  constructor(teams, rules) {
    this.rules = rules;
    // crew: null = fresh, full crew; otherwise what it carries into its next duel.
    this.teams = teams.map((t) => t.map((id) => ({ id, crew: null, energy: null, lost: false })));
    this.next = [0, 0];   // index of each team's ship that fights next
    this.duels = [];      // one result per duel fought: { ships, crew, winner }
  }

  get over() { return this.next.some((n, p) => n >= this.teams[p].length); }

  /** Team index that won, -1 if both ran out together, null while still going. */
  get winner() {
    if (!this.over) return null;
    const left = this.next.map((n, p) => n < this.teams[p].length);
    return left[0] ? 0 : left[1] ? 1 : -1;
  }

  /** The two ships of the next duel: { ids, crew, energy }, where null means full. */
  nextDuel() {
    const entries = this.teams.map((t, p) => t[this.next[p]]);
    return { ids: entries.map((e) => e.id), crew: entries.map((e) => e.crew), energy: entries.map((e) => e.energy) };
  }

  remaining(p) { return this.teams[p].length - this.next[p]; }

  /**
   * Read the result of a finished duel from its world: a ship that is alive
   * keeps its crew, plus the crew still out in its crewed drones (they fly
   * home between duels).
   */
  static resultOf(world) {
    const crew = world.ships.map((s) => {
      if (!s.alive) return 0;
      let c = s.crew;
      for (const d of world.drones) if (d.alive && d.owner === s && d.ab?.crewFromShip) c += Math.max(0, Math.round(d.crew));
      return Math.max(1, Math.min(s.crewMax, c));
    });
    return { crew, energy: world.ships.map((s) => (s.alive ? Math.round(s.energy * 100) / 100 : 0)) };
  }

  /**
   * Record a finished duel (see resultOf). `crew[p]` is what player p's ship
   * has left; 0 means it was destroyed and that team's next ship comes in.
   */
  record({ crew, energy = [] }) {
    const ids = this.nextDuel().ids;
    crew.forEach((c, p) => {
      const e = this.teams[p][this.next[p]];
      if (c <= 0) { e.lost = true; e.crew = 0; e.energy = null; this.next[p]++; return; }
      e.crew = this.rules.survivorKeepsCrew === false ? null : c;
      e.energy = this.rules.survivorKeepsEnergy && energy[p] != null ? energy[p] : null;
    });
    const alive = crew.map((c) => c > 0);
    const winner = alive[0] && !alive[1] ? 0 : alive[1] && !alive[0] ? 1 : -1;
    const result = { ships: ids, crew: crew.slice(), winner };
    this.duels.push(result);
    return result;
  }
}

// ---------------------------------------------------------------- online checks
// Online, the other browser can send anything. These turn its messages into
// known-good values, or null to ignore the message, before the game uses them.

/**
 * A team sent by the other player: 1 to `maxShips` known ship ids.
 * @param {(id: string) => boolean} isShip
 */
export function checkTeam(team, isShip, maxShips = 64) {
  if (!Array.isArray(team) || !team.length || team.length > maxShips) return null;
  return team.every((id) => typeof id === 'string' && isShip(id)) ? team.slice() : null;
}

/**
 * Could `drawTeam` have drawn this team for this budget under these rules?
 * Online, the other player's team must pass this, so a modified client can't
 * field a team worth more than its budget: scores add up to at most `budget`
 * (or a lone cheapest ship, when the budget is below every ship), and repeats
 * only where the rules allow them.
 * @param {string[]} team  ship ids, already checked with checkTeam
 * @param {number} budget
 * @param {object[]} ships  ship configs (each has id and score)
 * @param {object} rules    config/teams.json
 */
export function teamFits(team, budget, ships, rules) {
  const byId = new Map(ships.map((s) => [s.id, s]));
  if (!team.length || !team.every((id) => byId.has(id))) return false;
  const gap = rules.duplicateGap ?? 0;
  for (let i = 0; i < team.length; i++) {
    const before = team.slice(0, i);
    if (!rules.allowDuplicates && before.includes(team[i])) return false;
    if (rules.allowDuplicates && before.slice(Math.max(0, i - gap)).includes(team[i])) return false;
  }
  if (teamScore(team, (id) => byId.get(id)) <= budget) return true;
  const cheapest = Math.min(...ships.map((s) => s.score));
  return team.length === 1 && byId.get(team[0]).score === cheapest && cheapest > budget;
}

/**
 * The host's result for the duel in progress: crew and (optionally) energy
 * for both ships, whole crew from 0 to each ship's crewMax, energy from 0 to
 * each ship's battery size.
 * @param {object} msg
 * @param {{ crewMax: number, energyMax: number }[]} limits  the two ships fighting
 */
export function checkDuelResult(msg, limits) {
  const ok = (a, max, whole) => Array.isArray(a) && a.length === limits.length
    && a.every((v, i) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max(i) && (!whole || Number.isInteger(v)));
  if (!ok(msg?.crew, (i) => limits[i].crewMax, true)) return null;
  const energy = msg.energy == null ? limits.map(() => null) : msg.energy;
  if (msg.energy != null && !ok(energy, (i) => limits[i].energyMax, false)) return null;
  return { crew: msg.crew.slice(), energy: energy.slice() };
}
