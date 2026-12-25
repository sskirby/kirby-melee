// The campaign that is under way, kept in this browser (localStorage) after everything that is done in it, so that it
// goes on where it was after the page closes. There is one: a new campaign takes its place.

import { parseCampaign, type Campaign } from './campaign.ts';
import type { CampaignConfig, ShipConfig } from './types.ts';

const KEY = 'kirbyMelee.campaign';

/** The campaign that is kept, or null if there is none, or none that these rules and ships allow (they may be tweaked: it stays kept). */
export function loadCampaign(rules: CampaignConfig, ships: readonly ShipConfig[]): Campaign | null {
  try { return parseCampaign(localStorage.getItem(KEY), rules, ships); } catch { return null; } // (blocked)
}

export function saveCampaign({ state }: Campaign): void {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* blocked or full: it lasts until the page closes */ }
}
