// Communities v9 redesign preview — a DEV-ONLY no-auth route (OUTSIDE the
// (app) group), following the /liveroom-v2-preview + /terminal-preview
// convention: it renders the REAL CommunitiesView over the REAL
// getCommunities() data so the redesign can be reviewed/verified without a
// session. The real /communities route keeps its full auth gate untouched;
// this page hard-404s outside `next dev` so production exposes nothing.
import { notFound } from "next/navigation";
import { getCommunities } from "@/lib/communities/discovery";
import { CommunitiesView } from "@/components/communities/CommunitiesView";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Communities — Preview",
};

export default async function CommunitiesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const communities = await getCommunities();
  return (
    // The app shell normally mounts the DiamondRewards bus; the preview
    // mounts its own so heart-tap FX behave identically here.
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4 py-6 sm:px-7">
        <CommunitiesView communities={communities} />
      </div>
    </DiamondRewardsProvider>
  );
}
