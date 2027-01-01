// Frat Profile (/sq/[id]/profile) — founder vision 2026-08-27: every frat
// gets a profile page with graphic AND banner. Server shell: DB-backed
// frats resolve here with the GET /api/frats/[id] include shape and render
// pre-serialized; demo-cohort / local-only ids (which have no DB row by
// design) fall through to the client FratProfileFallback, which re-runs
// the FratRoom's own resolution (localStorage + demo cohorts) and 404s
// honestly when nothing matches.
//
// A phone has its own page here (components/frats/phone/FratPage), which
// knows the demo cohort too and says so itself when nothing matches.
import { getCurrentUser } from "@/lib/auth";
import { withBadges } from "@/lib/frats/badges";
import { readFratWithRoster } from "@/lib/frats/read";
import { serializeFrat } from "@/lib/frats/serialize";
import { likelyPhone } from "@/lib/likelyPhone";
import {
  FratProfile,
  FratProfileFallback,
} from "@/components/frats/FratProfile";
import { FratPagePhone } from "@/components/frats/phone/FratPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";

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

  const onPhone = await likelyPhone();
  const user = await getCurrentUser();
  const me = user && {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  };
  const start = frat && serializeFrat(frat);
  // What the members wear beside their names is on the phone's page alone.
  const phone = (
    <FratPagePhone key={id} id={id} start={start && onPhone ? await withBadges(start) : start} me={me} />
  );
  const desktop = start ? <FratProfile frat={start} serverBacked /> : <FratProfileFallback id={id} />;
  return <TwoLayouts desktop={onPhone ? phone : desktop} phone={phone} likelyPhone={onPhone} />;
}
