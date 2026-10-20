// GET /api/marketplace/collections/[key] — ONE collection's page payload.
//
// THIS ROUTE IS THE THING THE CODEBASE WAS MISSING. `getCollectionBySlug` is
// `server-only` and consumed directly by the /collections/[slug] server
// component, and the only HTTP endpoints under /api/collections/[id] are
// generate, heart, render and traits. So no client component — no tab, no
// modal, no dock row — could read a single collection's detail over fetch.
// Every marketplace surface that needed one had to be handed a fixture.
//
// `key` is an id OR a slug, because the page addresses collections by slug
// while the dock and the modal carry an id. resolveCollectionKey takes either;
// making each caller know which it holds is how one subject ends up with two
// identifiers (the chat room already did exactly that).

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { getMarketCollection } from "@/lib/marketplace/collection";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!key) {
    return NextResponse.json(
      { error: "BAD_KEY", message: "A collection id or slug is required." },
      { status: 400 }
    );
  }

  // Browse surface: optional auth, never a 401. The viewer id only decides
  // `viewerIsCreator`-shaped facts, not visibility.
  const user = await getCurrentUser();
  // The viewer's demo switch, per request: whether the header's floor, listed
  // count and top offer include the synthesized book and the seeded offers.
  const demo = await getDemoMode();

  let collection;
  try {
    collection = await getMarketCollection(key, user?.id ?? null, demo);
  } catch (err) {
    // Degrade inside a 200 rather than 5xx, so the client can tell a failed
    // read from a collection that does not exist — those want an inline retry
    // and a not-found page respectively.
    console.error("[marketplace/collection] load failed:", err);
    return NextResponse.json({
      collection: null,
      error: "READ_FAILED",
      message: "Could not read this collection.",
    });
  }

  if (!collection) {
    return NextResponse.json(
      { collection: null, error: "NOT_FOUND", message: "No such collection." },
      { status: 404 }
    );
  }
  return NextResponse.json({ collection });
}
