import { getCommunities } from "@/lib/communities/discovery";
import { getPreLaunchProjects } from "@/lib/grind/preLaunch";
import { CommunitiesView } from "@/components/communities/CommunitiesView";
import { getDemoMode } from "@/lib/demoModeServer";

export const dynamic = "force-dynamic";

// Communities discovery (/communities) — the directory users reach from the
// left-nav "Communities" item. Thin server shell: loads every community and
// hands them to the client CommunitiesView (search / filter / sort / cards
// linking to /c/[mint]).
//
// THE PRE-LAUNCH TAB IS REAL (2026-10-17, docs/pre-launch-marketing-
// 2026-10-17.md §3.5a): the campaigns the composer's pre-launch marketing
// step registers, read by src/lib/grind/preLaunch.ts. REAL ROWS ALWAYS WIN,
// the rule discovery's directory keeps: one real campaign means the tab shows
// real campaigns only, and only an empty read hands the tab nothing — where
// CommunitiesView stands the demo fixture in for a viewer whose demo switch
// is on (switch off: the honest empty state). Fixture rows and real rows
// never share the grid. The reader answers [] rather than throwing, so the
// tab can never take this page down.
export default async function CommunitiesPage() {
  const demo = await getDemoMode();
  const communities = await getCommunities(demo);
  // Each project renders as ITS card from this same directory — the
  // identical community card, not a lookalike (founder 2026-10-15).
  const preLaunch = await getPreLaunchProjects(communities);
  return (
    <CommunitiesView
      communities={communities}
      grindProjects={preLaunch.length > 0 ? preLaunch : undefined}
    />
  );
}
