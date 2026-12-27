// /market-preview: the diamond NFT marketplace and the Vault on a phone (/diamonds), on
// their samples alone.
//
// Hard-404s outside `next dev`, like the other previews. It reads no database.

import { notFound } from "next/navigation";
import { MarketStage } from "@/components/diamonds/phone/MarketStage";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sigma — Marketplace preview" };

export default function MarketPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MarketStage />;
}
