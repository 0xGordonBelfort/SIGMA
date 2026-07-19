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
import {
  ShellTopBar,
  TopBarProvider,
} from "@/components/chrome/TopBarContext";
import { TwoToneTheme } from "@/components/chrome/TwoToneTheme";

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
      {/* Round 24: the platform SigmaTopBar mounts at the SHELL level on
          every page — this preview mirrors AppShell's mount so the
          Communities redesign is reviewed under the standard bar (its old
          locked CommunitiesTopBar is superseded by the rollout).
          Round 27: AppShell now pairs the bar with the shell-level
          TwoToneTheme (app-wide palette) — mirrored here the same way. */}
      <TopBarProvider>
        <div className="min-h-screen bg-ink-900 px-4 pt-4 pb-6 sm:px-7">
          <TwoToneTheme />
          <ShellTopBar />
          <CommunitiesView communities={communities} />
        </div>
      </TopBarProvider>
    </DiamondRewardsProvider>
  );
}
