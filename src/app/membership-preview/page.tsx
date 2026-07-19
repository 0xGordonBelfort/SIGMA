// Membership tab preview — DEV-ONLY no-auth route (OUTSIDE the (app)
// group), following the /badges-preview + /referrals-preview
// convention: renders the REAL PanelMembershipTab at wallet-panel width
// in four frozen states (Matrix-only, Gold owner with a team, Delta
// seat, lapsed/grace) so every state is screenshotable without a
// session. Demo mode never mutates (adds/removes/cancels no-op).
// Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import {
  PanelMembershipTab,
  type MembershipDemo,
} from "@/components/wallet/PanelMembershipTab";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Membership — Preview",
};

const IN_20_DAYS = new Date(Date.now() + 20 * 86400e3).toISOString();
const IN_3_DAYS = new Date(Date.now() + 3 * 86400e3).toISOString();
const IN_12_HOURS = new Date(Date.now() + 12 * 3600e3).toISOString();

const MATRIX_ONLY: MembershipDemo = {
  summary: {
    matrix: {
      id: "demo-sub-1",
      status: "ACTIVE",
      method: "SOLANA",
      currentPeriodEnd: IN_20_DAYS,
      priceUsd: 18,
      cancelPending: false,
      renewalDue: false,
    },
    goldOrg: null,
    deltaSeat: null,
    diamondMultiplier: 1,
  },
};

const GOLD_OWNER: MembershipDemo = {
  summary: {
    matrix: null,
    goldOrg: {
      id: "demo-org-1",
      slug: "builder-corp",
      name: "Builder Corp",
      badgeUrl: null,
      status: "ACTIVE",
      seats: 3,
      monthlyUsd: 126,
      method: "usdc",
      currentPeriodEnd: IN_3_DAYS,
      renewalDue: true,
    },
    deltaSeat: null,
    diamondMultiplier: 2,
  },
  members: [
    {
      id: "m1",
      user: {
        id: "u1",
        username: "degenqueen",
        displayName: "Degen Queen",
        avatarUrl: null,
      },
    },
    {
      id: "m2",
      user: {
        id: "u2",
        username: "solmaxi",
        displayName: "Sol Maxi",
        avatarUrl: null,
      },
    },
    {
      id: "m3",
      user: {
        id: "u3",
        username: "quietwhale",
        displayName: null,
        avatarUrl: null,
      },
    },
  ],
};

const DELTA_SEAT: MembershipDemo = {
  summary: {
    matrix: null,
    goldOrg: null,
    deltaSeat: { slug: "builder-corp", name: "Builder Corp", badgeUrl: null },
    diamondMultiplier: 2,
  },
};

const LAPSED_GRACE: MembershipDemo = {
  summary: {
    matrix: {
      id: "demo-sub-2",
      status: "GRACE_PERIOD",
      method: "SOLANA",
      currentPeriodEnd: IN_12_HOURS,
      priceUsd: 18,
      cancelPending: false,
      renewalDue: true,
    },
    goldOrg: {
      id: "demo-org-2",
      slug: "late-labs",
      name: "Late Labs",
      badgeUrl: null,
      status: "PAST_DUE",
      seats: 2,
      monthlyUsd: 117,
      method: "usdc",
      currentPeriodEnd: new Date(Date.now() - 2 * 86400e3).toISOString(),
      renewalDue: true,
    },
    deltaSeat: null,
    diamondMultiplier: 1,
  },
  members: [
    {
      id: "m4",
      user: {
        id: "u4",
        username: "latelarry",
        displayName: "Late Larry",
        avatarUrl: null,
      },
    },
  ],
};

const STATES: { label: string; demo: MembershipDemo }[] = [
  { label: "Matrix only (USDC, healthy)", demo: MATRIX_ONLY },
  { label: "Gold owner · team · renewal due soon", demo: GOLD_OWNER },
  { label: "Delta seat", demo: DELTA_SEAT },
  { label: "Lapsed — Matrix grace + org PAST_DUE", demo: LAPSED_GRACE },
];

export default function MembershipPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-screen bg-black px-6 py-8">
      <h1 className="text-xl font-extrabold text-white mb-1">
        Membership tab — state gallery
      </h1>
      <p className="text-[12px] text-ink-400 mb-6">
        The real PanelMembershipTab at wallet-panel width. Demo mode —
        actions render but never mutate.
      </p>
      <div className="flex flex-wrap gap-5 items-start">
        {STATES.map(({ label, demo }) => (
          <div key={label} className="w-[340px]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-500 mb-2">
              {label}
            </div>
            {/* Panel-like frame: charcoal card, same radius family the
                wallet popover uses. */}
            <div className="rounded-2xl border border-ink-700 bg-ink-900 p-3.5">
              <PanelMembershipTab demo={demo} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
