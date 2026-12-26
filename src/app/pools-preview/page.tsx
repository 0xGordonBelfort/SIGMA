// /pools-preview: the drawing of Swap and Liquidity pools on a phone
// (components/pools/phone says what is drawn, and that none of it is wired).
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
