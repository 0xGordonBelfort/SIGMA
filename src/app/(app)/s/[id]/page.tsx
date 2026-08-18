// Per-syndicate room (/s/[id]) — thin shell. Syndicates live in the demo
// layer (demo cohort + the creator's localStorage), so resolution AND the
// members-only decision happen in the client SyndicateRoom. When the real
// Syndicate model lands, this page takes over the lookup + membership
// check server-side (the community /c/[mint] pattern).
import { SyndicateRoom } from "@/components/syndicates/SyndicateRoom";

export const dynamic = "force-dynamic";

export default async function SyndicateRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <SyndicateRoom id={id} />;
}
