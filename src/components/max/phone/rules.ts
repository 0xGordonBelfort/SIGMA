// A model's rules while they are being set: as they are typed, whether they can be saved, and what
// is saved then.

import { ASSET_KINDS, MOST_RULE_USD, type AssetKind, type Rules } from "@/lib/max/agent/types";

export interface Draft {
  position: string;
  day: string;
  can: readonly AssetKind[];
}

export const draftOf = (rules: Rules): Draft => ({ position: String(rules.positionUsd), day: String(rules.dayLossUsd), can: rules.can });

/** What is saved: whole dollars, and only what can be traded here. */
export const rulesOf = (draft: Draft, kinds: readonly AssetKind[]): Rules => ({
  positionUsd: Number(draft.position),
  dayLossUsd: Number(draft.day),
  can: ASSET_KINDS.filter((k) => kinds.includes(k) && draft.can.includes(k)),
});

/** Why they can't be saved yet: it stands on the slide. */
export function wrongIn(draft: Draft, kinds: readonly AssetKind[]): string | null {
  const { positionUsd, dayLossUsd, can } = rulesOf(draft, kinds);
  if (!(positionUsd > 0) || !(dayLossUsd > 0)) return "Set both limits";
  if (positionUsd > MOST_RULE_USD || dayLossUsd > MOST_RULE_USD) return `The most is $${MOST_RULE_USD.toLocaleString("en-US")}`;
  return can.length === 0 ? "Pick what it can trade" : null;
}

export function changedFrom(rules: Rules, draft: Draft, kinds: readonly AssetKind[]): boolean {
  const next = rulesOf(draft, kinds);
  return next.positionUsd !== rules.positionUsd || next.dayLossUsd !== rules.dayLossUsd || kinds.some((k) => next.can.includes(k) !== rules.can.includes(k));
}

export const toggled = (draft: Draft, kind: AssetKind): Draft => ({ ...draft, can: draft.can.includes(kind) ? draft.can.filter((k) => k !== kind) : [...draft.can, kind] });
