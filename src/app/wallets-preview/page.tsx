// /wallets-preview: the drawing of an account's wallets (components/wallets/
// phone/Wallets.tsx says what is drawn, and that none of it is wired).
//
// Hard-404s outside `next dev`, like the other previews. It reads no database.

import { notFound } from "next/navigation";
import { WalletsStage } from "@/components/wallets/phone/WalletsStage";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sigma — Wallets preview" };

export default function WalletsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <WalletsStage />;
}
