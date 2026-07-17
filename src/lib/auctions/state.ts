// Auctions — pure status helpers (pill meta mirrors bagwork's TONE system).

import { endingSoon, ended } from "./format";
import type { AuctionVM } from "./types";

export type AuctionPillTone = "live" | "ending" | "mystery" | "reserve" | "done";

/** Card status pill: money states solid, informational states glassy —
 *  exactly the bagwork status-pill grammar. */
export function auctionPill(a: AuctionVM): { label: string; tone: AuctionPillTone } {
  if (a.status !== "LIVE" || ended(a.endsAt)) return { label: "Ended", tone: "done" };
  // Loot boxes carry the SAME status pills as every other auction — the
  // mystery is the contents, not the auction state.
  if (a.reserveMet === false) return { label: "Reserve not met", tone: "reserve" };
  if (endingSoon(a.endsAt)) return { label: "Ending", tone: "ending" };
  return { label: "Live", tone: "live" };
}

export const PILL_TONE: Record<AuctionPillTone, string> = {
  live: "bg-green-400 text-black shadow-[0_0_14px_rgba(74,222,128,0.35)]",
  ending: "bg-amber-400 text-black animate-pulse",
  mystery: "bg-black/60 text-violet-300 ring-1 ring-inset ring-violet-400/45 backdrop-blur-sm",
  reserve: "bg-black/60 text-ink-300 ring-1 ring-inset ring-white/15 backdrop-blur-sm",
  done: "bg-black/60 text-ink-300 ring-1 ring-inset ring-white/15 backdrop-blur-sm",
};

export const PILL_TIP: Record<AuctionPillTone, string> = {
  live: "Live — highest bid when the clock dies takes it",
  ending: "Ending — under an hour left; late bids extend the clock",
  mystery: "Loot box — contents revealed to the winner",
  reserve: "Bidding is open but the seller's reserve isn't met yet",
  done: "This auction has ended",
};
