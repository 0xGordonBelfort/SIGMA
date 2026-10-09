// The dock's category pills — All / PFPs / 404 / TCG / Art / Gaming.
//
// ⚠️ COLLECTION HAS NO CATEGORY COLUMN. A creator cannot declare what their
// collection is, so this classifies from what the row DOES carry: its supply,
// its trait-layer shape, and its name. The pills therefore filter
// deterministically and usefully today, and the moment Collection.category
// lands this becomes the fallback for legacy rows only (see GAP_CATEGORY).
//
// The heuristic is written to be defensible rather than clever — each rule
// states the property it reads and why that property implies the category:
//
//   404     A collection pegged to a token. The peg is the definition, so this
//           is the ONE category that is not a guess: it asks the peg resolver.
//   TCG     Trading cards come in graded tiers and print runs, which shows up
//           as a layer literally named for rarity/edition/set/holo.
//   PFPs    A generative avatar: a large supply over a layered trait stack
//           with a head/eyes/mouth/headwear layer. The dominant NFT shape.
//   Gaming  Named or layered for play — weapon/armor/class/level/skin.
//   Art     The residual, and deliberately so: a small-supply collection with
//           no generative layer stack is a 1/1 art drop, which is exactly what
//           "Art" means here. A residual that catches everything unmatched is
//           honest only because it is the broadest of the five.
//
// Order matters: a collection can satisfy two rules, and the list above is the
// precedence. 404 wins over everything because the peg is a fact about the
// collection rather than an inference from its art.

import type { MarketCategory } from "./types";

export type ConcreteCategory = Exclude<MarketCategory, "All">;

/** What the classifier needs. Deliberately a plain shape, not a Prisma row,
 *  so it can be called from a loader, a test or a client filter. */
export interface ClassifyInput {
  name: string;
  symbol?: string | null;
  description?: string | null;
  supply: number;
  /** Trait layer names, lowercased or not — matching is case-insensitive. */
  layerNames?: string[];
  /** True when a pegged token resolves for this collection. */
  pegged?: boolean;
}

const TCG_LAYER = /\b(rarity|edition|set|holo|foil|grade|series|card)\b/i;
const TCG_NAME = /\b(tcg|card|cards|deck|pack|booster)\b/i;

const PFP_LAYER = /\b(head|face|eyes|mouth|hair|headwear|hat|skin|body|clothes|outfit|accessor)/i;
const PFP_NAME = /\b(pfp|punk|ape|bear|cat|dog|citizen|netizen|avatar|head)/i;

const GAME_LAYER = /\b(weapon|armor|armour|class|level|skin|mount|ability|element)\b/i;
const GAME_NAME = /\b(game|gaming|quest|arena|raid|hero|guild|battle|realm)\b/i;

const ART_NAME = /\b(art|gallery|canvas|print|study|series|edition|photo)\b/i;

/** The supply above which a collection reads as generative rather than 1/1.
 *
 *  250 rather than a rounder number: a 1/1 artist's drop is tens of pieces, a
 *  PFP collection is thousands, and the gap between them is wide enough that
 *  the exact threshold does not decide many rows. */
const GENERATIVE_SUPPLY = 250;

export function classifyCollection(input: ClassifyInput): ConcreteCategory {
  const layers = (input.layerNames ?? []).join(" ");
  const text = `${input.name} ${input.symbol ?? ""} ${input.description ?? ""}`;

  // 404 is a fact, not an inference.
  if (input.pegged) return "404";

  if (TCG_LAYER.test(layers) || TCG_NAME.test(text)) return "TCG";

  // ⚠️ THE LAYER STACK IS THE SIGNAL, NOT THE SUPPLY — and getting this
  // backwards is a mistake this function shipped with.
  //
  // The first version gated every PFP branch on `supply >= GENERATIVE_SUPPLY`.
  // Run against the real catalog, that filed a 30-item collection whose layers
  // are literally Background / Body / Accessory as "Art", because 30 < 250. But
  // a layered avatar stack IS a generative avatar collection at any size; what
  // supply actually distinguishes is a 1/1 artist drop (no stack) from a
  // generated set (a stack), and that distinction is the STACK'S PRESENCE, not
  // its height. An edition of 30 generated PFPs is a small PFP collection, not
  // a painting.
  //
  // So a named avatar layer decides on its own. The weaker signals — a name
  // that merely SOUNDS like a PFP collection, or an unnameable stack — still
  // want scale before they outvote the Art residual, because "Ape" in a title
  // is not evidence of anything on a collection of four.
  if (PFP_LAYER.test(layers)) return "PFPs";

  if (GAME_LAYER.test(layers) || GAME_NAME.test(text)) return "Gaming";

  if (input.supply >= GENERATIVE_SUPPLY && PFP_NAME.test(text)) return "PFPs";

  if (input.supply >= GENERATIVE_SUPPLY && (input.layerNames?.length ?? 0) >= 3) {
    return "PFPs";
  }

  if (ART_NAME.test(text)) return "Art";

  // Residual. A collection with no layer stack and no other signal is a 1/1
  // drop, which is what "Art" means here. It catches everything unmatched, and
  // that is honest only because it is the broadest of the five.
  return "Art";
}

/** Does a collection pass the pill the dock has selected? */
export function matchesCategory(
  category: MarketCategory,
  collectionCategory: ConcreteCategory
): boolean {
  return category === "All" || category === collectionCategory;
}

/** Every pill, in the order the row renders them. "All" leads. */
export const MARKET_CATEGORIES: MarketCategory[] = [
  "All",
  "PFPs",
  "404",
  "TCG",
  "Art",
  "Gaming",
];
