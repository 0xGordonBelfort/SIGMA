// /diamonds/collection/[slug] — a collection's MARKET page in production:
// banner, stats row, Explore / Items / Traits tabs, the items grid and the
// Buy/Sell bar. Every real marketplace collection card lands here (founder
// 2026-11-12: "route cards to the real collection page without the preview
// shell, signed in as the actual user").
//
// The body is the same component /preview?view=collection mounts; the
// difference is the frame. Here it renders inside the (app) layout, so the
// shell is the REAL AppShell with the signed-in viewer (the (app) layout's
// auth gate applies), not /preview's hardcoded "degen" fixture viewer.
//
// It lives under /diamonds because it is a marketplace page: the dock and
// fixed-pane rules in src/components/dock/constants.ts register it there.
// Sample (demo) collections have no row behind them and keep opening their
// brand page, /collections/[slug] — see collectionHref.
//
// A phone has the ones it lists open over its own marketplace, and any other at its own
// address, /collections/[slug], as that same page standing by itself.

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { CollectionBody } from "@/app/preview/CollectionPreviewClient";
import { ToCollectionPhone } from "@/components/collections/phone/CollectionPhone";
import { isListed } from "@/components/diamonds/phone/desk";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { getCollectionBySlug } from "@/lib/collections/getCollections";
import { collectionBrandHref } from "@/lib/collections/href";
import { likelyPhone } from "@/lib/likelyPhone";

export const dynamic = "force-dynamic";

export default async function CollectionMarketPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (await likelyPhone()) {
    const one = await getCollectionBySlug(slug, null);
    redirect(one && isListed(one) ? `/diamonds?tab=collections&one=${encodeURIComponent(slug)}` : collectionBrandHref(slug));
  }
  return (
    <TwoLayouts
      desktop={
        // CollectionBody calls useSearchParams, which needs a Suspense boundary.
        <Suspense fallback={null}>
          <CollectionBody collectionKey={slug} />
        </Suspense>
      }
      phone={<ToCollectionPhone slug={slug} />}
      likelyPhone={false}
    />
  );
}
