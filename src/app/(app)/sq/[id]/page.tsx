// Per-frat room (/sq/[id]) — thin shell. Frats live in the demo layer
// (demo cohort + the creator's localStorage), so resolution AND the
// members-only decision happen in the client FratRoom. When the real
// Frat model lands, this page takes over the lookup + membership check
// server-side (the community /c/[mint] pattern).
import { FratRoom } from "@/components/frats/FratRoom";

export const dynamic = "force-dynamic";

export default async function FratRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <FratRoom id={id} />;
}
