// /bag-work — RETIRED AS A PAGE (founder 2026-10-11: "move the entire
// Bagwork page into the marketplace as a navigation tab, coming after
// Auctions. It no longer has its own page").
//
// The board now lives at /diamonds?tab=bagwork. Its server data is loaded by
// the marketplace shell, src/app/(app)/diamonds/page.tsx.
//
// ⚠️ A REDIRECT, NOT A 404, AND NOT A 308. BountyShareMenu has been minting
// `${origin}/bag-work` into feed posts, DMs and copied links for as long as
// the board has existed, and those links are already live on beta — a 404
// would break every one of them retroactively. `redirect` sends a 307:
// `permanentRedirect`'s 308 is cached by browsers indefinitely and could not
// be walked back if this move is ever reversed.
//
// loading.tsx was DELETED alongside this: a redirect-only page does no async
// work, so Next would have flashed the full board skeleton and then bounced.
import { redirect } from "next/navigation";

export default function BagWorkPage() {
  redirect("/diamonds?tab=bagwork");
}
