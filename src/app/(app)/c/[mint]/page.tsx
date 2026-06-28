// Per-community route (/c/[mint]) — the canonical short URL for a token's
// community. Thin server shell mirroring diamonds/[id]: it resolves the mint
// from the params and hands it to the client CommunityPage. The data layer
// (resolve the Community + TokenLaunch by mint, notFound() on a miss, then
// the token-gate wall) layers on here in later steps.
import { CommunityPage } from "@/components/communities/CommunityPage";

export const dynamic = "force-dynamic";

export default async function TokenCommunityPage({
  params,
}: {
  params: Promise<{ mint: string }>;
}) {
  const { mint } = await params;
  return <CommunityPage mint={mint} />;
}
