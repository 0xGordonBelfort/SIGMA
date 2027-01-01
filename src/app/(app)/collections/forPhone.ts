import "server-only";

// A collection as its page on a phone is sent it.

import type { CollectionRow } from "@/components/diamonds/phone/realCollections";
import { landingFixtureBySlug } from "@/lib/collections/landingFixtures";
import type { CollectionVM } from "@/lib/collections/types";
import { classifyCollection, type ConcreteCategory } from "@/lib/marketplace/category";
import { prisma } from "@/lib/prisma";

/** With its kind, found as GET /api/collections?kinds=1 finds it: the table has no such column. */
export async function forPhone(c: CollectionVM): Promise<CollectionRow> {
  if (c.demo) return { ...c, category: (landingFixtureBySlug(c.slug)?.category as ConcreteCategory | undefined) ?? "Art" };
  const layers = await prisma.traitLayer.findMany({ where: { collectionId: c.id }, select: { name: true } }).catch(() => []);
  return { ...c, category: classifyCollection({ name: c.name, symbol: c.symbol, description: c.description, supply: c.supply, layerNames: layers.map((l) => l.name), pegged: false }) };
}

/** Nothing came back for this address: there is no such collection, or there is and it could
 *  not be read, which is no reason to say that it is gone. */
export async function isNone(slug: string): Promise<boolean> {
  try {
    return (await prisma.collection.count({ where: { slug } })) === 0;
  } catch {
    return false; // The database did not answer this either: the page offers another try.
  }
}
