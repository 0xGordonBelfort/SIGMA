// Max AI — Core Lore: client-safe types + constants.
//
// EVERYTHING in this file must remain free of server-only imports
// (no Prisma, no `next/headers`, no `import "server-only"`). The
// admin manager (`MaxLoreManager.tsx`) is a `"use client"` component
// that needs CATEGORY_META and the type definitions, so this module
// is deliberately structured to be safe for the client bundle.
//
// The server-side counterpart (`./lore.ts`) re-exports these so
// route handlers can keep importing from one place if they prefer.
// New code on the server can import directly from `./lore.ts`; new
// code on the client must import from `./lore-types.ts`.
//
// Why the split exists:
//   Previously this file was inlined into `./lore.ts` alongside the
//   Prisma-backed helpers (getActiveLore, listLoreEntries, …). The
//   admin client component imported CATEGORY_META from there, which
//   caused Webpack to bundle Prisma + its Node-only dependencies
//   for the browser. That broke hydration on the admin lore page —
//   the page got stuck on "Loading" because the JS chunk failed to
//   evaluate before `useEffect` could fire. Pulling these
//   client-safe primitives into their own module severs the
//   server-only dependency chain.

/** The canonical Lore category enum mirrored from prisma/schema. */
export type MaxLoreCategory =
  | "PUMP_MAX_PRESALE"
  | "PREDICTION_MARKET"
  | "MEME_COIN"
  | "PERSONALITY"
  | "WHATS_WORKING"
  | "WHATS_NOT_WORKING"
  | "PLATFORM_FEATURE"
  | "GENERAL";

/** Shape of a lore entry as it travels over the wire and through
 *  the in-process cache. Mirrors the Prisma row but stays string-
 *  typed for serialization concerns (dates as ISO strings would be
 *  cleaner in the future; today we still use Date objects on the
 *  server and string ISO on the client — the API JSON conversion
 *  collapses them automatically). */
export interface MaxLoreEntry {
  id: string;
  title: string;
  content: string;
  category: MaxLoreCategory;
  tags: string[];
  priority: number;
  isActive: boolean;
  pinned: boolean;
  sourceUrl: string | null;
  expiresAt: Date | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Display metadata per category — label + description for the
 *  admin UI's filter chips and the chat-prompt header. Pure values
 *  (no functions, no DB access) so this is safe in the client
 *  bundle. */
export const CATEGORY_META: Record<
  MaxLoreCategory,
  { label: string; description: string }
> = {
  PUMP_MAX_PRESALE: {
    label: "Pump.Max Raise",
    description:
      "Specific Pump.Max raises — outcomes, lessons, post-mortems.",
  },
  PREDICTION_MARKET: {
    label: "Prediction Market",
    description: "Prediction market outcomes and resolution stories.",
  },
  MEME_COIN: {
    label: "Meme Coin",
    description: "Tokens that launched on the platform — narrative + outcome.",
  },
  PERSONALITY: {
    label: "Personality",
    description: "Founders, crews, and key personalities on Sigma.",
  },
  WHATS_WORKING: {
    label: "What's Working",
    description: "Strategies, formats, hosting patterns that win.",
  },
  WHATS_NOT_WORKING: {
    label: "What's Not Working",
    description: "Known issues, anti-patterns, lessons learned.",
  },
  PLATFORM_FEATURE: {
    label: "Platform Feature",
    description: "How features work (Pump.Max mechanics, points playbook).",
  },
  GENERAL: {
    label: "General",
    description: "Lore that doesn't fit the other buckets.",
  },
};

/** Iteration order for category filters / selectors — matches the
 *  declaration order of the enum above so admin chips and the
 *  Prisma schema stay in lock-step. */
export const ALL_CATEGORIES: MaxLoreCategory[] = [
  "PUMP_MAX_PRESALE",
  "PREDICTION_MARKET",
  "MEME_COIN",
  "PERSONALITY",
  "WHATS_WORKING",
  "WHATS_NOT_WORKING",
  "PLATFORM_FEATURE",
  "GENERAL",
];
