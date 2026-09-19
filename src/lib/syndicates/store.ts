// Local Syndicate store — READ-ONLY since the Syndicates→Frats unification:
// creation now goes through CreateDockPanel into the frats store, so this
// module only loads syndicates the retired Create Syndicate flow persisted
// in THIS browser (localStorage). CommunitiesView / FratRoom /
// FratsChatDropdown still read them so those legacy rows keep appearing on
// the unified board. Same storage discipline as the Spaces review bench:
// hydrate AFTER mount (reading localStorage in a useState initializer
// would diverge SSR vs client), tolerate corrupt/absent data, and never
// throw in private mode.

import type { SyndicateVM } from "./demo";

const KEY = "sigma:syndicates:v1";

export function loadLocalSyndicates(): SyndicateVM[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Shape check covers every field the board dereferences — a corrupt
    // row drops silently rather than white-screening the board.
    return parsed.filter((s): s is SyndicateVM => {
      if (typeof s !== "object" || s === null) return false;
      const v = s as SyndicateVM;
      return (
        typeof v.id === "string" &&
        typeof v.name === "string" &&
        typeof v.artSeed === "string" &&
        typeof v.motif === "string" &&
        typeof v.hue === "number" &&
        typeof v.pnl7dUsd === "number" &&
        typeof v.pnl7dPct === "number" &&
        Array.isArray(v.members) &&
        v.members.every(
          (m) =>
            typeof m === "object" &&
            m !== null &&
            typeof m.handle === "string" &&
            typeof m.displayName === "string"
        )
      );
    });
  } catch {
    return [];
  }
}
