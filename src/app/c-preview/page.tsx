// DEV-ONLY bench for the Community chat room (/c-preview, ?wall=1 for the
// gate-wall branch). The real /c/[mint] sits behind the (app) auth wall;
// this mounts the SAME CommunityPage with fixture props, per the house
// preview convention. Hard-404s outside next dev.
import { notFound } from "next/navigation";
import { CommunityPage } from "@/components/communities/CommunityPage";

export const dynamic = "force-dynamic";

export default async function CommunityRoomPreview({
  searchParams,
}: {
  searchParams: Promise<{ wall?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { wall } = await searchParams;
  return (
    <div className="min-h-screen bg-ink-900 px-4 pt-4">
      <CommunityPage
        mint="PREVIEWMINT11111111111111111111111111111111"
        name="Grindset"
        ticker="GRIND"
        imageUrl={null}
        gateMint="PREVIEWMINT11111111111111111111111111111111"
        minHoldRaw="1000000000"
        memberCount={18_420}
        allowed={wall !== "1"}
        hasWallet
        balanceRaw="2500000000"
        joined={false}
        creator={{ handle: "lockedin", avatarUrl: null, isReal: false }}
        creatorLive
        marketCapUsd={12_800_000}
        change24hPct={34.2}
        demo
      />
    </div>
  );
}
