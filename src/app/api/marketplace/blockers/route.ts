// GET /api/marketplace/blockers — the marketplace's handover document, served.
//
// src/lib/marketplace/gaps.ts opens by claiming that this route "enumerates
// them, and the handover document is generated rather than remembered". This
// makes that true.
//
// WHY IT IS AN ENDPOINT RATHER THAN A MARKDOWN FILE. The marketplace is wired
// against a MINTING schema that has no secondary market, so a dozen surfaces
// are each missing a piece of the same few things. Written as prose, those
// notes drift: one route says "no listings table", another says "listings
// aren't indexed yet", and the actual scope of the remaining work is
// recoverable only by reading every file. The registry is the single source of
// truth, every loader attaches the SAME object, and this route publishes it —
// so the answer to "what is left to build" is read from the code rather than
// from anyone's memory of it.
//
// And when a capability lands, deleting its entry from the registry is a type
// error at every site that claimed it. That is the reminder you want.
//
// Public, unauthenticated, and cheap: ALL_GAPS is a constant.

import { NextResponse } from "next/server";
import { ALL_GAPS } from "@/lib/marketplace/gaps";
import type { MarketGap } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** Themes, so the response reads as a document rather than a flat list.
 *
 *  Grouped by `field` rather than by a tag on each gap: the registry's entries
 *  are written to be read at the point they bite, and adding a taxonomy column
 *  to each one would be a second thing to keep in step with the first. */
const THEMES: { title: string; blurb: string; fields: string[] }[] = [
  {
    title: "The secondary market",
    blurb:
      "The schema models MINTING. Nothing records that an owner offered a piece for sale, that it changed hands, or what anyone bid — so every price, floor, listed count and sale figure in the marketplace is downstream of these.",
    fields: [
      "listings",
      "secondarySales",
      "offers",
      "transfers",
      "floorUsd",
      "royaltyPct",
      "itemOwnership",
      "auctionCollectionLink",
      "activityAirdrop",
      "priceHistory",
    ],
  },
  {
    title: "The 404 hybrid",
    blurb:
      "A 404 is a token pegged to an NFT collection. The peg does not exist in the data model, and the escrow leg that makes a swap possible does not exist on chain.",
    fields: ["peggedToken", "escrow404", "fdvUsd"],
  },
  {
    title: "Settlement and money",
    blurb:
      "What it would take to move an NFT for money, and to price that move honestly.",
    fields: ["nftSettlement", "nftFeeModel"],
  },
  {
    title: "Identity, privacy and classification",
    blurb:
      "Smaller gaps, each of which currently costs a column or a navigation link.",
    fields: [
      "category",
      "socials",
      "portfolioBreadth",
      "evmWalletIdentity",
      "collectionChatRoom",
    ],
  },
];

export async function GET() {
  const byField = new Map<string, MarketGap>(ALL_GAPS.map((g) => [g.field, g]));

  const groups = THEMES.map((t) => ({
    title: t.title,
    blurb: t.blurb,
    blockers: t.fields.map((f) => byField.get(f)).filter((g): g is MarketGap => !!g),
  }));

  // Anything the themes forgot still has to appear. A blocker that exists in
  // the registry and in no group would be invisible in the only document
  // anyone reads before building the missing piece.
  const grouped = new Set(groups.flatMap((g) => g.blockers.map((b) => b.field)));
  const ungrouped = ALL_GAPS.filter((g) => !grouped.has(g.field));
  if (ungrouped.length > 0) {
    groups.push({
      title: "Ungrouped",
      blurb: "In the registry but not yet placed in a theme.",
      blockers: ungrouped,
    });
  }

  return NextResponse.json({
    // The flat array stays, for machine readers and for anything that just
    // wants a count.
    blockers: ALL_GAPS,
    count: ALL_GAPS.length,
    mockedCount: ALL_GAPS.filter((g) => g.mocked).length,
    groups,
  });
}
