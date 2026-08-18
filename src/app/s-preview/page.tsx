// DEV-ONLY bench for the Syndicate chat room (/s-preview?id=<syndicate id>,
// defaults to the demo #1). The real /s/[id] sits behind the (app) auth
// wall; this mounts the SAME SyndicateRoom with the fixture passed
// directly, per the house preview convention. Hard-404s outside next dev.
import { notFound } from "next/navigation";
import { SyndicateRoom } from "@/components/syndicates/SyndicateRoom";
import { PREVIEW_SYNDICATES } from "@/lib/syndicates/demo";

export const dynamic = "force-dynamic";

export default async function SyndicateRoomPreview({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { id } = await searchParams;
  return (
    <div className="min-h-screen bg-ink-900 px-4 pt-4">
      <SyndicateRoom
        id={id ?? PREVIEW_SYNDICATES[0].id}
        fixture={PREVIEW_SYNDICATES}
      />
    </div>
  );
}
