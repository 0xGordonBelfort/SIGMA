// /diamonds/auctions — the PARENT of /diamonds/auctions/[id], which had no
// page of its own. Without this file the URL fell through to
// /diamonds/[id] with id "auctions" and rendered "Page not found" — the
// path a viewer gets by trimming an auction's own URL. The auctions list
// lives in the marketplace shell as a tab, so this sends them there (the
// same tab AuctionDetailView's back link targets).
//
// 307 (`redirect`), not 308, for the reason /bag-work gives: a permanent
// redirect is cached by browsers and could not be walked back.
import { redirect } from "next/navigation";

export default function AuctionsIndexPage() {
  redirect("/diamonds?tab=auctions");
}
