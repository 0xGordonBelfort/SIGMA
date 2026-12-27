// /pools-preview: Swap and Liquidity pools on a phone (/swap), on their samples alone.
//
// Hard-404s outside `next dev`, like the other previews. It reads no database.

import { notFound } from "next/navigation";
import { PoolsStage } from "@/components/pools/phone/PoolsStage";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sigma — Pools preview" };

export default function PoolsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <PoolsStage />;
}
