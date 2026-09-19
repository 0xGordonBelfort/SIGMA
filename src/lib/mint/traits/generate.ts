// The generative engine — weighted trait assignment, uniqueness, rarity.
//
// PURE AND DETERMINISTIC. No Prisma, no fetch, no Date.now(), no Math.random().
// Everything comes in as arguments and the RNG is seeded, which is what makes
// this testable and reproducible: the same seed and the same layers always
// produce the same collection, so a creator can regenerate a preview and get
// the art they were shown rather than a new roll.
//
// ── WHAT THIS DOES NOT DO ──
//   It does not composite images. Assignment for 10,000 pieces is milliseconds
//   of arithmetic; compositing 10,000 PNGs is a batch job measured in minutes
//   and cannot happen inside a request. Generation therefore produces the trait
//   assignment, the rarity and the metadata, and leaves `imageUrl` null.
//
//   The compositing half lives in ./render (one piece) and ./renderWorker (a
//   queued job, one page at a time), driven by /api/collections/cron/render.
//   Keeping them separate is what lets this module stay pure and deterministic
//   while the renderer does network and storage work.

export type LayerSpec = {
  name: string;
  zIndex: number;
  /** false → the generator may leave this layer empty on a piece, which is how
   *  "no accessory" becomes a legitimate and often rare outcome. */
  required: boolean;
  values: { name: string; imageUrl: string; weight: number }[];
};

export type GeneratedPiece = {
  index: number;
  /** { layerName: valueName }. A layer left empty is ABSENT from the map
   *  rather than present with a null — "None" is the absence of a trait, and
   *  rarity counts it that way. */
  traits: Record<string, string>;
  rarityScore: number;
  rarityRank: number;
};

export type GenerateResult =
  | { ok: true; pieces: GeneratedPiece[]; maxCombinations: number }
  | {
      ok: false;
      reason:
        | "NO_LAYERS"
        | "EMPTY_LAYER"
        | "BAD_WEIGHT"
        | "SUPPLY_EXCEEDS_COMBINATIONS"
        | "EXHAUSTED";
      detail: string;
      /** Present on SUPPLY_EXCEEDS_COMBINATIONS so the caller can say what is
       *  actually achievable rather than just refusing. */
      maxCombinations?: number;
    };

/** mulberry32 — small, fast, seeded. Deliberately not Math.random(): a
 *  regenerated preview must reproduce the art the creator was shown. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Weighted pick. Weights are RELATIVE and normalised per layer, so a creator
 *  can add a value later without restating every other weight. */
function pickWeighted<T extends { weight: number }>(
  items: T[],
  rng: () => number
): T {
  const total = items.reduce((n, i) => n + i.weight, 0);
  let r = rng() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  // Floating-point drift can leave r fractionally positive after the loop.
  // Returning the last item is correct, not a fallback: the cumulative weight
  // has been exhausted.
  return items[items.length - 1];
}

/** How many DISTINCT pieces these layers can express.
 *
 *  An optional layer contributes (values + 1) because "empty" is a real,
 *  distinguishable outcome. Getting this wrong in the other direction is what
 *  lets a generator be asked for more pieces than exist and spin forever. */
export function maxCombinations(layers: LayerSpec[]): number {
  return layers.reduce(
    (n, l) => n * (l.values.length + (l.required ? 0 : 1)),
    1
  );
}

export function generateCollection(args: {
  layers: LayerSpec[];
  supply: number;
  /** Same seed + same layers → same collection. */
  seed: number;
}): GenerateResult {
  const { layers, supply, seed } = args;

  if (layers.length === 0) {
    return { ok: false, reason: "NO_LAYERS", detail: "Add at least one trait layer." };
  }
  for (const l of layers) {
    if (l.values.length === 0) {
      return {
        ok: false,
        reason: "EMPTY_LAYER",
        detail: `Layer "${l.name}" has no values.`,
      };
    }
    for (const v of l.values) {
      if (!Number.isFinite(v.weight) || v.weight <= 0) {
        return {
          ok: false,
          reason: "BAD_WEIGHT",
          detail: `"${l.name} / ${v.name}" has a weight of ${v.weight}. A weight must be greater than zero or the value can never be selected.`,
        };
      }
    }
  }

  const combos = maxCombinations(layers);
  // FAIL CLOSED, WITH THE NUMBER. Asking for more unique pieces than the
  // layers can express is not a rare edge — it is what happens when someone
  // types 10,000 over three layers of four values. Refusing with the real
  // ceiling lets them add values or lower supply; a silent retry loop would
  // simply never terminate.
  if (supply > combos) {
    return {
      ok: false,
      reason: "SUPPLY_EXCEEDS_COMBINATIONS",
      detail: `These layers can make ${combos.toLocaleString()} unique pieces, but ${supply.toLocaleString()} were requested. Add more trait values, make a layer optional, or lower the supply.`,
      maxCombinations: combos,
    };
  }

  const ordered = [...layers].sort((a, b) => a.zIndex - b.zIndex);
  const rng = makeRng(seed);

  const seen = new Set<string>();
  let raw: { index: number; traits: Record<string, string> }[] = [];

  // ── DENSE CASE: enumerate instead of sampling ──
  //
  // Rejection sampling degrades badly as the requested supply approaches the
  // size of the space: the last few combinations need astronomically many
  // draws when weights are skewed, because the sampler keeps re-drawing the
  // combos it has already used. Asking for exactly the maximum (144 of 144)
  // failed EXHAUSTED — immediately after the ceiling check had told the
  // creator 144 was achievable, which is the worst possible contradiction.
  //
  // When the request is dense, enumerate the whole space, shuffle it with the
  // same seeded RNG, and take what is needed. Weights deliberately stop
  // mattering here, and that is correct rather than a compromise: if you need
  // 144 of 144 possible pieces you need every one of them, so there is nothing
  // left for a weight to influence.
  //
  // Bounded on BOTH conditions. Density alone is not enough — a 90% request
  // against a 50-million-combo space would enumerate 50 million rows.
  const ENUMERATION_CEILING = 200_000;
  const dense = supply / combos > 0.5 && combos <= ENUMERATION_CEILING;

  if (dense) {
    const all: Record<string, string>[] = [];
    const build = (i: number, acc: Record<string, string>) => {
      if (all.length > ENUMERATION_CEILING) return;
      if (i === ordered.length) {
        all.push({ ...acc });
        return;
      }
      const layer = ordered[i];
      for (const v of layer.values) {
        acc[layer.name] = v.name;
        build(i + 1, acc);
        delete acc[layer.name];
      }
      // The "empty" branch for an optional layer — a real, distinguishable
      // outcome, counted by maxCombinations as (values + 1).
      if (!layer.required) build(i + 1, acc);
    };
    build(0, {});

    // Fisher-Yates with the seeded RNG, so a regenerated preview reproduces
    // the art the creator was shown.
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [all[i], all[j]] = [all[j], all[i]];
    }
    raw = all.slice(0, supply).map((traits, index) => ({ index, traits }));
  }

  // Rejection sampling with a bounded budget. As the space fills, collisions
  // rise; the budget is generous but finite so a pathological weighting cannot
  // hang the request. EXHAUSTED is reported honestly rather than returning a
  // short collection that looks complete.
  const maxAttempts = Math.max(supply * 50, 10_000);
  let attempts = 0;

  while (!dense && raw.length < supply && attempts < maxAttempts) {
    attempts++;
    const traits: Record<string, string> = {};
    for (const layer of ordered) {
      if (!layer.required) {
        // An optional layer competes against an implicit "empty" whose weight
        // is the layer's average — so "no accessory" is about as likely as any
        // one accessory, rather than vanishing or dominating.
        const avg =
          layer.values.reduce((n, v) => n + v.weight, 0) / layer.values.length;
        const pick = pickWeighted(
          [...layer.values, { name: "", imageUrl: "", weight: avg }],
          rng
        );
        if (!pick.name) continue;
        traits[layer.name] = pick.name;
      } else {
        traits[layer.name] = pickWeighted(layer.values, rng).name;
      }
    }
    // Key on the ORDERED layer list so two identical assignments always
    // produce the same key regardless of insertion order.
    const key = ordered.map((l) => `${l.name}=${traits[l.name] ?? ""}`).join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    raw.push({ index: raw.length, traits });
  }

  if (raw.length < supply) {
    return {
      ok: false,
      reason: "EXHAUSTED",
      detail: `Only ${raw.length.toLocaleString()} unique pieces could be found in ${attempts.toLocaleString()} attempts. The weights are probably concentrated on a few values — flatten them or add more.`,
      maxCombinations: combos,
    };
  }

  // ── Rarity ──
  // Standard trait-rarity scoring: for each trait a piece carries, add
  // (total pieces / pieces sharing that trait). A trait one piece in a
  // thousand has contributes 1000; one that half the collection shares
  // contributes 2. Summing gives a score where higher is rarer.
  //
  // Counted over the GENERATED collection, not the configured weights — the
  // weights are an intent, and with a small supply the realised distribution
  // can differ from it noticeably. Rarity must describe what was actually
  // made, which is also what a holder can verify.
  const counts = new Map<string, number>();
  for (const p of raw) {
    for (const [layer, value] of Object.entries(p.traits)) {
      const k = `${layer}=${value}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }

  const scored = raw.map((p) => {
    let score = 0;
    for (const [layer, value] of Object.entries(p.traits)) {
      const c = counts.get(`${layer}=${value}`) ?? 1;
      score += raw.length / c;
    }
    return { ...p, rarityScore: score };
  });

  // Rank AFTER the whole collection exists — rarity is only knowable then.
  // Ties break on index so the ranking is deterministic and reproducible.
  const byScore = [...scored].sort(
    (a, b) => b.rarityScore - a.rarityScore || a.index - b.index
  );
  const rankByIndex = new Map<number, number>();
  byScore.forEach((p, i) => rankByIndex.set(p.index, i + 1));

  return {
    ok: true,
    maxCombinations: combos,
    pieces: scored.map((p) => ({
      index: p.index,
      traits: p.traits,
      rarityScore: p.rarityScore,
      rarityRank: rankByIndex.get(p.index)!,
    })),
  };
}

/** Standard NFT metadata for one generated piece. Matches the shape both
 *  Metaplex and OpenSea read, so one output serves every chain the adapters
 *  cover. */
export function metadataFor(args: {
  collectionName: string;
  symbol: string;
  description: string | null;
  piece: GeneratedPiece;
  imageUrl: string | null;
}): Record<string, unknown> {
  return {
    name: `${args.collectionName} #${args.piece.index + 1}`,
    symbol: args.symbol,
    description: args.description ?? "",
    image: args.imageUrl,
    attributes: Object.entries(args.piece.traits).map(([trait_type, value]) => ({
      trait_type,
      value,
    })),
    properties: {
      // Rarity travels with the item so a marketplace does not have to
      // recompute it across the collection to sort by it.
      rarity_score: Number(args.piece.rarityScore.toFixed(4)),
      rarity_rank: args.piece.rarityRank,
    },
  };
}
