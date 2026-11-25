// The DEX's Creators tab data — the communities hub (founder 2026-11-23).
//
// Every token launch auto-creates a community, so the DEX's Creators tab and
// the standalone /communities page were one surface twice. The tab now renders
// the full CommunitiesView, and /communities 307s to /launchpad?tab=creator.
// This is the loader the old /communities page ran, moved verbatim so the
// directory and the Pre-launch tab keep reading exactly what they read there:
// discovery's network-filtered directory (getCommunities), and the pre-launch
// campaigns built from THAT directory (getPreLaunchProjects(communities)) —
// scripts/verify-robinhood-network.ts pins both lines in this file.
//
// Two callers (2026-11-24): /launchpad, for a ?tab=creator request (a load, a
// reload, an arrival from another route), and GET /api/communities/hub, which
// the Creators tab reads on a click onto it and once on idle after /launchpad
// loads (lib/communities/useCreatorsHub). No other tab's page request reads
// the directory.

import "server-only";
import { getCommunities, type CommunityCardVM } from "@/lib/communities/discovery";
import { getPreLaunchProjects } from "@/lib/grind/preLaunch";
import type { GrindProjectVM } from "@/lib/grind/types";

export type CreatorsHub =
  | {
      ok: true;
      communities: CommunityCardVM[];
      /** Present only when at least one REAL campaign exists. Absent, the
       *  Pre-launch tab stands in the demo cohort for a viewer whose switch
       *  is on (switch off: the honest empty state) — exactly what the old
       *  /communities page passed. Never `[]`, which would suppress that. */
      grindProjects?: GrindProjectVM[];
    }
  /** The directory read failed. On /communities that fell through to the
   *  app's error page; on the DEX only the Creators tab says so. */
  | { ok: false };

export async function loadCreatorsHub(demo: boolean): Promise<CreatorsHub> {
  try {
    const communities = await getCommunities(demo);
    // Each project renders as ITS card from this same directory — the
    // identical community card, not a lookalike (founder 2026-10-15). The
    // reader answers [] rather than throwing.
    const preLaunch = await getPreLaunchProjects(communities);
    return {
      ok: true,
      communities,
      grindProjects: preLaunch.length > 0 ? preLaunch : undefined,
    };
  } catch (e) {
    console.warn(
      "[/launchpad?tab=creator] communities directory failed:",
      e instanceof Error ? e.message : e
    );
    return { ok: false };
  }
}
