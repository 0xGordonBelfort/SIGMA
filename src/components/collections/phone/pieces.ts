// What the server's two lists of pieces become, and how their pages go together.

import type { Piece } from "@/components/diamonds/phone/types";

/** One that is minted has an id of its own, and a number where it is one of the generated.
 *  One that is only generated has nothing but its place among them. */
export interface PieceRow {
  id?: string;
  itemIndex?: number | null;
  index?: number;
  imageUrl: string | null;
}

export function pieceIn({ id, itemIndex, index, imageUrl }: PieceRow): Piece {
  const at = itemIndex ?? index ?? null;
  return { id: id ?? `piece ${index}`, n: at === null ? null : at + 1, imageUrl };
}

/** The next page under the ones that are here. While it was on its way somebody may have
 *  minted one: the pages have moved along by it, and what comes twice is left out. A page
 *  with nothing new in it is the last there is. */
export function joined(here: readonly Piece[], page: readonly Piece[], total: number): { rows: readonly Piece[]; total: number } {
  const seen = new Set(here.map((one) => one.id));
  const fresh = page.filter((one) => !seen.has(one.id));
  const rows = [...here, ...fresh];
  return { rows, total: fresh.length === 0 ? rows.length : Math.max(total, rows.length) };
}

/** What part of them somebody has: "100%", "33.3%", "<0.1%". */
export function partText(pct: number): string {
  if (!(pct > 0)) return "0%";
  return pct < 0.1 ? "<0.1%" : `${Number(pct.toFixed(1))}%`;
}
