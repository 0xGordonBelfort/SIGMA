// DEMO-ONLY: sample minted pieces that top up a collection's minted rail so
// it reads as a full row, like Trending Now (founder 2026-11-11: "seed
// enough mock minted pieces to fill the carousel completely").
//
// ⚠️ FIXTURES, NOT ROWS. Nothing here touches the Mint catalog — writing
// fake Mint rows would put invented mints into the table every surface
// (holders, activity, the mint surface's grid) reads as truth. The rail pads
// itself client-side instead, and ONLY behind the viewer's demo switch: with
// `demo` false this returns [] and the rail shows real mints alone.
//
// Plain module (no "use client", no "server-only") — the rail imports it.

/** The rail reads as full at this many pieces: 8 × (208 + 8) = 1728px,
 *  wider than the main column at every dock-bearing desktop width, so the
 *  marquee runs the way Trending Now's does. */
export const DEMO_RAIL_TARGET = 8;

export type DemoMintedPiece = {
  id: string;
  itemIndex: null;
  imageUrl: string;
  /** Display number, continuing after the real pieces. */
  label: string;
  mock: true;
};

/** `count` sample pieces for `collectionKey`, numbered from `startAt`.
 *  Deterministic per collection (seeded art), so a reload shows the same
 *  row. Returns [] when the viewer's demo switch is off. */
export function demoMintedPieces(
  collectionKey: string,
  count: number,
  startAt: number,
  demo: boolean
): DemoMintedPiece[] {
  if (!demo || count <= 0) return [];
  return Array.from({ length: count }, (_, i) => {
    const n = startAt + i;
    return {
      id: `demo-mint-${collectionKey}-${n}`,
      itemIndex: null,
      imageUrl: `https://picsum.photos/seed/${encodeURIComponent(collectionKey)}-mint-${n}/416/416`,
      label: `#${n}`,
      mock: true as const,
    };
  });
}
