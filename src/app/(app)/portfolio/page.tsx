// Dashboard (/portfolio) — the ONE surface the left-nav "Dashboard" row opens.
//
// It owns both halves now (founder, 2026-10-09):
//   HOLDINGS  net worth, token holdings, LP positions, diamond points +
//             collectibles, and a unified activity log.
//   CREATOR   the launches you created, Big Red, pools, membership, earnings,
//             engagement, creator tools — plus the creator-revenue band and,
//             for a founder, the founder tools.
//
// The route KEEPS the path /portfolio. The label moved, the URL did not: that
// is deliberate, and "fixing" the nav href to /dashboard is the single most
// likely wrong edit here. /dashboard still renders the creator half on its own
// as a working direct URL (old links and bookmarks), but it has no entry point
// in the nav and the Σ wallet bubble's competing Dashboard button is gone.
//
// ⚠️ THIS PAGE IS STILL PERSONAL AND STILL OWNER-ONLY. It renders the viewer's
// own portfolio, never a foreign one — that was decided explicitly and the
// merge does not touch it. The public surface for someone else's holdings is
// the Holdings tab on their profile. Do not add an ?owner= parameter here.
//
// Thin server shell: resolve the viewer, assemble both view models, hand them
// to the client PortfolioView. The Green Diamond balance is the viewer's real
// persisted count and the launches are a real query; the SOL / USDC balances +
// address come live from the wallet on the client. Holdings / LP / activity are
// the demo fallback until their read layers land (see lib/portfolio/demo). No
// funds move and no credentials are entered here — those actions stay in the
// user's real wallet, per the app's safety rules.
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { getDemoMode } from "@/lib/demoModeServer";
import { getPortfolioDemo } from "@/lib/portfolio/demo";
import { loadCreatorHub } from "@/lib/dashboard/loadCreatorHub";
import { loadReferralsScreen } from "@/lib/referrals/loadReferralsScreen";
import { ReferralsScreen } from "@/components/referrals/ReferralsScreen";
import { PortfolioView } from "@/components/portfolio/PortfolioView";
import { PhoneDashboard } from "@/components/rewards/phone/PhoneDashboard";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { likelyPhone } from "@/lib/likelyPhone";
import { FounderToolsSection } from "@/app/(app)/dashboard/FounderToolsSection";
import { CreatorRevenueSections } from "@/app/(app)/dashboard/CreatorRevenueSections";

export const dynamic = "force-dynamic";

export default async function PortfolioPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  // The viewer's demo switch, read once per request and passed down.
  const demo = await getDemoMode();

  // Real persisted Green Diamond balance; everything else is the demo fallback
  // under the viewer's switch, an empty view model otherwise, until the client
  // overlays the live SOL / USDC balances and the real read layers.
  // Number()-wrapped: BigInt post-migration; RSC props can't carry BigInt.
  const data = { ...getPortfolioDemo(demo), greenDiamonds: Number(user.greenDiamonds) };

  // ⚠️ SEQUENTIAL, NOT Promise.all. DATABASE_URL points at Supabase's pooler on
  // :6543, which runs in TRANSACTION mode — each transaction can land on a
  // different backend connection, and Prisma's prepared statements then fail
  // with `prepared statement "sNNN" does not exist`. Concurrent queries fail
  // fastest. getPortfolioDemo() is synchronous anyway, so there is nothing to
  // overlap here; keep it that way if a second read is ever added.
  //
  // ⚠️ COST NOTE, deliberately accepted. /portfolio used to issue ZERO queries
  // (getCurrentUser is React-cache-memoised, so free) and it is the busiest
  // authenticated surface in the app — the nav row in both shells and both
  // "History / All activity" tiles land here. This adds one indexed findMany on
  // createdById, take: 50. For the overwhelming majority of users it returns no
  // rows. If it ever shows up in traces, the fix is to defer it behind the
  // Creator mode rather than to drop it.
  const creator = await loadCreatorHub(user.id, demo);
  // The Rewards tab's body. Same loader /referrals uses, so the two surfaces
  // cannot disagree about what has been earned.
  const referrals = await loadReferralsScreen(user);

  // ⚠️ FOUNDER TOOLS CROSS THE BOUNDARY AS A SLOT, NOT A BOOLEAN. PortfolioView
  // is a CLIENT component. Passing `founder={true/false}` and branching inside
  // it would ship the whole founder-tools subtree to every visitor's bundle and
  // move the gate client-side; rendering it HERE, on the server, means a
  // non-founder is never sent the markup at all — the same property the
  // standalone /dashboard has. The real boundary is still `requireAdmin()`
  // inside /api/admin/*; this is defence in depth, not the lock.
  const founder = isAdminUser(user);

  const desktop = (
    <PortfolioView
      data={data}
      creator={creator}
      rewards={<ReferralsScreen {...referrals} />}
      // Demo-only by construction: getCreatorRevenueDemo() returns null with
      // the viewer's switch off and the component renders nothing. The Managed
      // lists box that used to ride inside it is REAL now and PortfolioView
      // mounts it itself from `creator.launches` (founder 2026-10-17).
      creatorRevenue={<CreatorRevenueSections />}
      founderTools={founder ? <FounderToolsSection /> : null}
    />
  );
  // On a phone the Rewards page takes the dashboard's place, with the rest of
  // it on the pages behind (founder, 2026-12-25; PhoneDashboard has their
  // words). It is the same person's own data, under the same rule: this page
  // answers about the viewer and nobody else.
  const phone = <PhoneDashboard handle={user.username} creator={creator} plans={referrals.badgeRows} founderTools={founder ? <FounderToolsSection /> : null} />;
  return <TwoLayouts desktop={desktop} phone={phone} likelyPhone={await likelyPhone()} />;
}
