// The one place a collection link's destination is spelled.
//
// Its own module, deliberately: it holds no sample rows, only the slug test
// against them, so a surface whose imports are pinned to real-data sources
// (src/components/launchpad/DexNftList.tsx — verify-dex-pass §I) can link
// through it without importing a fixture list.
import { landingFixtureBySlug } from "./landingFixtures";

/** The one place a collection card's destination is spelled: the
 *  collection's market page, /diamonds/collection/[slug] — banner, stats,
 *  Explore/Items/Traits, the items grid, the Buy/Sell bar — inside the real
 *  app shell as the signed-in viewer (founder 2026-11-12; replaces PR 62's
 *  /preview?view=collection, which rendered in the dev preview shell).
 *  EVERY collection link in the app reads this: the marketplace cards (hero
 *  slide, featured artists, 404 cards, the browse grid's CollectionCard, the
 *  dock's Collections rows), the DEX NFT list and the creator Tokens panel's
 *  NFT rows (founder 2026-11-12).
 *
 *  The market page resolves DATABASE collections only, so a sample slug
 *  opens its brand page (/collections/[slug]) instead, which does resolve
 *  samples with the viewer's demo switch on (founder 2026-11-12). */
export function collectionHref(slug: string): string {
  const s = encodeURIComponent(slug);
  return landingFixtureBySlug(slug) ? `/collections/${s}` : `/diamonds/collection/${s}`;
}

/** The collection's public BRAND page (banner, story, community). No longer
 *  a card's destination; reached from the mint surface's "Collection page"
 *  link. */
export function collectionBrandHref(slug: string): string {
  return `/collections/${encodeURIComponent(slug)}`;
}
