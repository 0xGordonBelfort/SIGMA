// Deterministic fallback art for NFT items and collection banners.
//
// WHY THIS EXISTS. GeneratedItem.imageUrl is NULL until the render worker
// composites the collection — generation assigns traits in milliseconds,
// compositing 10k images is a batch job, and Collection.imagesRendered is
// false for most rows in practice. A grid of blank tiles would make a real,
// fully-generated collection look broken.
//
// So an item with no composited art renders a figure derived from its OWN
// trait assignment: the same item is the same picture on every render and in
// every surface (grid, modal, holder strip, activity row), and the moment a
// render lands, imageUrl wins and this is never consulted again.
//
// ⚠️ THIS IS A PLACEHOLDER, NOT A TRAIT RENDERER. The colours are seeded from
// the trait VALUES, so two items sharing a headwear value get the same hat
// colour — which reads as coherent — but it is not the artist's layer stack.
// Nothing here should ever be presented as the collection's real art.
//
// Kept framework-free and dependency-free so a server loader, a route handler
// and a client component can all call it and agree.

/** FNV-1a with an avalanche mix.
 *
 *  The mix is not optional: without it, seeds differing only in a trailing
 *  digit ("…:bg:0" vs "…:bg:1") land close together and every card in the
 *  grid comes out the same colour. That bug shipped once in the fixtures and
 *  was fixed the same way. */
export function seedHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function pick<T>(arr: readonly T[], seed: string): T {
  return arr[Math.floor(seedHash(seed) * arr.length) % arr.length];
}

/* The item palette. Flat grounds with a figure on top — the reference treats
   the background as a trait, so the ground is the loudest colour and the
   figure is inset rather than bled to the tile edge. */
const GROUNDS = [
  "#F2D65C", "#9FD8CF", "#F0916A", "#B5A8E6", "#E8C9A0", "#8FC6E8",
  "#E6A6C8", "#A8D99A", "#F2B872", "#C3B8F0", "#7FC7B8", "#EDA8A0",
] as const;
const SKINS = ["#E8B88A", "#C98F63", "#D9A06B", "#F0CFA8"] as const;
const HATS = ["#1D1A2E", "#C0392B", "#2E6B5E", "#6B4BC2", "#EDD79A", "#1C2A4A"] as const;
const TORSOS = ["#241A3A", "#0B2F26", "#2E1414", "#1F2A44", "#3A2B13", "#2B1733"] as const;
const TIES = ["#4ADE80", "#38BDF8", "#F0ABFC", "#FBBF24", "#F87171", "#E2E8F0"] as const;

export interface DerivedItemArt {
  bg: string;
  fig: { skin: string; hat: string; torso: string; tie: string };
}

/**
 * Art for one item.
 *
 * @param collectionKey stable per collection (slug or id)
 * @param index         the item's position
 * @param traits        the item's assignment, so colour tracks trait value
 *                      rather than position — two items with the same hat
 *                      read as the same hat.
 */
export function deriveItemArt(
  collectionKey: string,
  index: number,
  traits?: { label: string; value: string }[]
): DerivedItemArt {
  const base = `${collectionKey}:${index}`;
  // Seed each slot from the matching trait value when one exists, so the
  // placeholder is at least internally consistent with the metadata.
  const byLabel = new Map(
    (traits ?? []).map((t) => [t.label.toLowerCase(), t.value])
  );
  const slot = (names: string[], fallback: string) => {
    for (const n of names) {
      const v = byLabel.get(n);
      if (v) return `${collectionKey}:${n}:${v}`;
    }
    return `${base}:${fallback}`;
  };

  return {
    bg: pick(GROUNDS, slot(["background", "bg", "ground"], "bg")),
    fig: {
      skin: pick(SKINS, slot(["skin", "body", "base"], "skin")),
      hat: pick(HATS, slot(["headwear", "hat", "head"], "hat")),
      torso: pick(TORSOS, slot(["body", "torso", "clothes", "outfit"], "torso")),
      tie: pick(TIES, slot(["accessory", "neck", "aura"], "tie")),
    },
  };
}

export interface DerivedCollectionArt {
  ground: string;
  wash: [string, string];
  disc: string;
}

/* Banner washes. Deep inks rather than the item palette's brights — the
   banner sits behind white type and the collection's identity block. */
const WASHES: readonly { ground: string; wash: [string, string]; disc: string }[] = [
  { ground: "#0B1526", wash: ["#12294A", "#1C4472"], disc: "#3A63A8" },
  { ground: "#10100B", wash: ["#2A2411", "#4A3D1C"], disc: "#A8873A" },
  { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" },
  { ground: "#140B16", wash: ["#2A1130", "#441C4E"], disc: "#9A3AA8" },
  { ground: "#160B0B", wash: ["#301112", "#4E1C1E"], disc: "#A83A3F" },
  { ground: "#0B0F16", wash: ["#111A30", "#1C284E"], disc: "#3A4FA8" },
];

/** Banner palette for a collection with no uploaded banner. */
export function deriveCollectionArt(collectionKey: string): DerivedCollectionArt {
  return pick(WASHES, `${collectionKey}:banner`);
}
