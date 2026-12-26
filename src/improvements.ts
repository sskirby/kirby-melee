// Improvements of the campaign's blueprints: which there are, which a blueprint can still take, and what they make of its
// ships. An improvement is an upgrade of the gauntlet (config/gauntlet.json, src/gauntlet.ts) or one of the campaign's own,
// which make a ship cheaper to build (config/campaign.json). What the player has is in the campaign's state (src/campaign.ts).

import { suits, withUpgrade } from './gauntlet.ts';
import type { CampaignConfig, CampaignImprovement, FittedShip, GauntletUpgrade, ShipConfig } from './types.ts';

/** An improvement as the campaign has it, wherever it comes from. */
export type Improvement = GauntletUpgrade & { room: number; build?: CampaignImprovement['build'] };

/** All that the campaign can offer. */
export function improvementsOf({ blueprints, improvements }: CampaignConfig, upgrades: readonly GauntletUpgrade[]): Improvement[] {
  const found = [...new Set([...blueprints.upgrades, ...blueprints.rare])].flatMap((id) => upgrades.find((u) => u.id === id) ?? []);
  return [
    ...found.map((u) => ({ ...u, room: 1 })),
    ...improvements.filter(({ id }, i) => !found.some((u) => u.id === id) && improvements.findIndex((one) => one.id === id) === i).map((own) => ({ ...own, limit: 1 })),
  ];
}

/** Is this improvement only found where there is a rare one? */
export const onlyRare = ({ blueprints: { upgrades, rare } }: CampaignConfig, id: string): boolean => rare.includes(id) && !upgrades.includes(id);

/** The gauntlet's upgrades that can be the perk of an ace. */
export const perksOf = ({ aces }: CampaignConfig, upgrades: readonly GauntletUpgrade[]): GauntletUpgrade[] => aces.perks.flatMap((id) => upgrades.find((u) => u.id === id) ?? []);

/** Can a blueprint of this ship that has these improvements take one more, in a blueprint with room for `most`? */
export function takes(ship: ShipConfig, has: readonly Improvement[], one: Improvement, most: number): boolean {
  return has.reduce((sum, i) => sum + i.room, one.room) <= most && has.filter((i) => i.id === one.id).length < one.limit && (!!one.build || suits(ship, one));
}

/** The ship as it is built from a blueprint with these improvements. */
export const improved = (ship: ShipConfig, has: readonly Improvement[]): FittedShip => has.reduce<FittedShip>(withUpgrade, ship);
