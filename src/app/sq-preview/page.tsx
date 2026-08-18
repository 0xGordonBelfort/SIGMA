// DEV-ONLY bench for the Frat chat room (/sq-preview, ?id= to pick a
// cohort frat — sq-galleyclub is the token-linked one, sq-nightshift has
// its founder live). The real /sq/[id] sits behind the (app) auth wall;
// this route exists so design passes can run without signing in.
import { notFound } from "next/navigation";
import { FratRoom } from "@/components/frats/FratRoom";
import { fratFromSyndicate, PREVIEW_FRATS } from "@/lib/frats/demo";
import { PREVIEW_SYNDICATES } from "@/lib/syndicates/demo";

// Unified category: the bench resolves BOTH eras, mirroring the real
// route (try ?id=<former-syndicate id> too).
const PREVIEW_ALL = [
  ...PREVIEW_FRATS,
  ...PREVIEW_SYNDICATES.map(fratFromSyndicate),
];

export default async function FratPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { id } = await searchParams;
  return (
    <div className="min-h-screen bg-ink-900 px-4 pt-4">
      <FratRoom id={id ?? "sq-nightshift"} fixture={PREVIEW_ALL} />
    </div>
  );
}
