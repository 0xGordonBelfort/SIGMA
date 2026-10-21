// Frat Profile (/sq/[id]/profile) — founder vision 2026-08-27: every frat
// gets a profile page with graphic AND banner. Server shell: DB-backed
// frats resolve here with the GET /api/frats/[id] include shape and render
// pre-serialized; demo-cohort / local-only ids (which have no DB row by
// design) fall through to the client FratProfileFallback, which re-runs
// the FratRoom's own resolution (localStorage + demo cohorts) and 404s
// honestly when nothing matches.
import { readFratWithRoster } from "@/lib/frats/read";
import { serializeFrat } from "@/lib/frats/serialize";
import {
  FratProfile,
  FratProfileFallback,
} from "@/components/frats/FratProfile";

export const dynamic = "force-dynamic";

export default async function FratProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // One committed snapshot, exactly as GET /api/frats/[id] reads it
  // (lib/frats/read).
  const frat = id.length <= 128 ? await readFratWithRoster(id) : null;

  if (frat) return <FratProfile frat={serializeFrat(frat)} serverBacked />;
  return <FratProfileFallback id={id} />;
}
