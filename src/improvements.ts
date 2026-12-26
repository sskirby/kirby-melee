// Improvements of the campaign's blueprints: which there are, which a blueprint can still take, and what they make of its
// ships. An improvement is an upgrade of the gauntlet (config/gauntlet.json, src/gauntlet.ts), one of the campaign's own,
// which make a ship cheaper to build, or the signature of one ship, which changes its abilities (config/campaign.json). What the player has is in the campaign's state (src/campaign.ts).

import { suits, withUpgrade } from './gauntlet.ts';
import { deepMerge } from './util.ts';
import type { CampaignConfig, CampaignImprovement, CampaignSignature, FittedShip, GauntletUpgrade, ShipConfig } from './types.ts';

/** An improvement as the campaign has it, wherever it comes from. */
export type Improvement = GauntletUpgrade & { room: number; build?: CampaignImprovement['build']; signature?: CampaignSignature };

/** A star, for every signature. */
const SIGNATURE_ICON = 'M12 1.500l3.200 6.900 7.500 0.900-5.500 5.200 1.400 7.400L12 18.200l-6.600 3.700 1.400-7.400L1.300 9.300l7.500-0.900z';

/** The id of a ship's signature among the improvements. */
export const signatureId = (ship: string): string => `signature:${ship}`;

/** All that the campaign can offer. */
export function improvementsOf({ blueprints, improvements, signatures }: CampaignConfig, upgrades: readonly GauntletUpgrade[]): Improvement[] {
  const found = blueprints.upgrades.flatMap((id) => upgrades.find((u) => u.id === id) ?? []);
  return [
    ...found.map((u) => ({ ...u, room: 1 })),
    ...improvements.filter(({ id }, i) => !found.some((u) => u.id === id) && improvements.findIndex((one) => one.id === id) === i).map((own) => ({ ...own, limit: 1 })),
    // (No other id has a colon.)
    ...signatures.map((signature) => ({ id: signatureId(signature.ship), name: signature.name, icon: SIGNATURE_ICON, description: signature.description, limit: 1, room: 1, signature })),
  ];
}

/** The gauntlet's upgrades that can be the perk of an ace. */
export const perksOf = ({ aces }: CampaignConfig, upgrades: readonly GauntletUpgrade[]): GauntletUpgrade[] => aces.perks.flatMap((id) => upgrades.find((u) => u.id === id) ?? []);

/** Can a blueprint of this ship that has these improvements take one more, in a blueprint with room for `most`? */
export function takes(ship: ShipConfig, has: readonly Improvement[], one: Improvement, most: number): boolean {
  return has.reduce((sum, i) => sum + i.room, one.room) <= most && has.filter((i) => i.id === one.id).length < one.limit 
    && (one.signature ? one.signature.ship === ship.id : !!one.build || suits(ship, one));
}

/** The ship with these changes to its abilities. */
export const withChange = (ship: ShipConfig, change: CampaignSignature['change']): FittedShip => deepMerge<FittedShip>(ship, change);

/** The ship as it is built from a blueprint with these improvements. Its signature comes first, whichever came first: the others make that better too. */
export function improved(ship: ShipConfig, has: readonly Improvement[]): FittedShip {
  const { change = {} } = has.find((one) => one.signature)?.signature ?? {};
  return has.reduce<FittedShip>(withUpgrade, withChange(ship, change));
}
