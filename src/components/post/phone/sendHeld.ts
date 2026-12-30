// A post with one of the reader's own positions in it: a thesis (POST /api/theses). Founder,
// 2026-12-30: "search and add a position they already have in a token and put it in the[i]r post. It
// would flip the post to a thesis at that point."

import type { Position } from "@/components/profile/phone/book";
import { thesisOn } from "@/components/profile/phone/chartOf";
import { sendThesis } from "@/components/token/phone/sendThesis";
import { subjectThesesUrl } from "@/components/token/phone/tabToken";
import type { CreateThesisBody } from "@/lib/thesis/types";

/** The words of a thesis (api/theses). */
export const THESIS_MAX = 280;

export interface HeldPick {
  position: Position;
  /** An open perp's own order, where it is known (profile/phone/chartOf openedBy). */
  order: number | null;
}

/** The route has nothing against the thesis, only against naming the trade: it has a thesis
 *  already, or the venue does not know it. */
const THE_TRADE = new Set(["TRADE_ALREADY_POSTED", "FILL_NOT_FOUND", "FILL_CLOSES_POSITION", "FILL_ASSET_MISMATCH", "NO_PERPS_WALLET", "VENUE_UNAVAILABLE"]);

export async function sendHeld({ position, order }: HeldPick, text: string, media: CreateThesisBody["media"]): ReturnType<typeof sendThesis> {
  const asset = thesisOn(position.on);
  if (!asset) return { ok: false, message: `${position.on.ticker} can't be added to a post.` };
  const body: CreateThesisBody = { text, asset, stance: position.perp?.side === "short" ? "SHORT" : "LONG", media };
  const from = subjectThesesUrl(asset);
  if (order === null) return sendThesis(body, from);
  const sent = await sendThesis({ ...body, fill: { venue: "hl-testnet", oid: order } }, from);
  return !sent.ok && sent.code && THE_TRADE.has(sent.code) ? sendThesis(body, from) : sent;
}
