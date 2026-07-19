// Referrals screen preview — DEV-ONLY no-auth route (OUTSIDE the (app)
// group), following the /badges-preview + /communities-preview
// convention: renders the REAL ReferralsScreen with representative mock
// data — both referral kinds populated, a claimable pending balance —
// plus the claim card frozen in each of its other states underneath
// (below-minimum, claims-not-configured, processing, success) so every
// state is screenshotable without a session. Hard-404s outside dev.
import { notFound } from "next/navigation";
import {
  ReferralsScreen,
  type TokenReferralSummary,
} from "@/components/referrals/ReferralsScreen";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Referrals — Preview",
};

const MOCK_TOKEN: TokenReferralSummary = {
  totals: {
    referredCount: 3,
    launchVolumeSol: 41.2,
    dexVolumeSol: 128.6,
    dexEarningsSol: 0.1929,
  },
  referred: [
    {
      username: "degenqueen",
      displayName: "Degen Queen",
      avatarUrl: null,
      joinedAt: "2026-05-02T12:00:00.000Z",
      launchVolumeSol: 22.4,
      dexVolumeSol: 87.1,
    },
    {
      username: "solmaxi",
      displayName: "Sol Maxi",
      avatarUrl: null,
      joinedAt: "2026-06-11T12:00:00.000Z",
      launchVolumeSol: 18.8,
      dexVolumeSol: 41.5,
    },
    {
      username: "quietwhale",
      displayName: null,
      avatarUrl: null,
      joinedAt: "2026-07-01T12:00:00.000Z",
      launchVolumeSol: 0,
      dexVolumeSol: 0,
    },
  ],
};

const MOCK_BADGES = [
  {
    key: "sub-1",
    username: "degenqueen",
    displayName: "Degen Queen",
    avatarUrl: null,
    tier: "MATRIX" as const,
    status: "ACTIVE" as const,
    monthlyUsd: 7.02,
  },
  {
    key: "sub-2",
    username: "solmaxi",
    displayName: "Sol Maxi",
    avatarUrl: null,
    tier: "MATRIX" as const,
    status: "GRACE_PERIOD" as const,
    monthlyUsd: 7.02,
  },
  {
    key: "org-1",
    username: "buildercorp",
    displayName: "Builder Corp",
    avatarUrl: null,
    tier: "GOLD" as const,
    status: "ACTIVE" as const,
    orgName: "Builder Corp",
    seats: 4,
    monthlyUsd: 27.0,
  },
];

export default function ReferralsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-screen bg-black pb-16">
      <ReferralsScreen
        referralUrl="https://sigma.app/signup?ref=demo1234"
        badgeMonthlyUsd={41.04}
        badgeRows={MOCK_BADGES}
        pendingCents={4863}
        paidCents={21060}
        demoToken={MOCK_TOKEN}
      />

      {/* Claim-card state gallery — the other four states, frozen. */}
      <div className="max-w-3xl mx-auto px-4 mt-4 space-y-3">
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-400">
          Claim states (preview gallery)
        </h2>
        <ReferralsScreen
          referralUrl="https://sigma.app/signup?ref=demo1234"
          badgeMonthlyUsd={0}
          badgeRows={[]}
          pendingCents={463}
          paidCents={0}
          demoToken={MOCK_TOKEN}
          demoClaim="below_min"
          claimOnly
        />
        <ReferralsScreen
          referralUrl="https://sigma.app/signup?ref=demo1234"
          badgeMonthlyUsd={0}
          badgeRows={[]}
          pendingCents={4863}
          paidCents={0}
          demoToken={MOCK_TOKEN}
          demoClaim="not_configured"
          claimOnly
        />
        <ReferralsScreen
          referralUrl="https://sigma.app/signup?ref=demo1234"
          badgeMonthlyUsd={0}
          badgeRows={[]}
          pendingCents={4863}
          paidCents={0}
          demoToken={MOCK_TOKEN}
          demoClaim="processing"
          claimOnly
        />
        <ReferralsScreen
          referralUrl="https://sigma.app/signup?ref=demo1234"
          badgeMonthlyUsd={0}
          badgeRows={[]}
          pendingCents={4863}
          paidCents={21060}
          demoToken={MOCK_TOKEN}
          demoClaim="success"
          claimOnly
        />
      </div>
    </div>
  );
}
