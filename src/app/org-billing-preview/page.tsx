// Org billing-card preview — DEV-ONLY no-auth route (OUTSIDE the (app)
// group), same convention as /membership-preview: renders the REAL
// OrgDashboard client component with mock props in the three billing-
// card moments (first activation, PAST_DUE renewal, ACTIVE-USDC
// renewal-due-soon) so the renew CTA is screenshotable without a
// session. Pay buttons hit the real (auth-gated) APIs and simply error
// sessionless — this gallery is for the STATES, not the flows.
// Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import { OrgDashboard } from "@/app/(app)/orgs/[slug]/dashboard/OrgDashboard";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Org billing — Preview",
};

const MEMBERS = [
  {
    id: "m1",
    addedAt: new Date(Date.now() - 12 * 86400e3).toISOString(),
    user: {
      id: "u1",
      username: "degenqueen",
      displayName: "Degen Queen",
      avatarUrl: null,
    },
  },
  {
    id: "m2",
    addedAt: new Date(Date.now() - 5 * 86400e3).toISOString(),
    user: {
      id: "u2",
      username: "solmaxi",
      displayName: "Sol Maxi",
      avatarUrl: null,
    },
  },
];

const BASE = {
  id: "demo-org",
  slug: "builder-corp",
  name: "Builder Corp",
  description: "Preview org",
  badgeUrl: null,
};

const STATES = [
  {
    label: "First activation (PENDING_PAYMENT)",
    org: {
      ...BASE,
      status: "PENDING_PAYMENT",
      currentPeriodEnd: null,
      hasStripe: false,
    },
  },
  {
    label: "Overdue renewal (PAST_DUE, USDC)",
    org: {
      ...BASE,
      name: "Late Labs",
      slug: "late-labs",
      status: "PAST_DUE",
      currentPeriodEnd: new Date(Date.now() - 2 * 86400e3).toISOString(),
      hasStripe: false,
    },
  },
  {
    label: "Renewal due soon (ACTIVE, USDC, ends in 3d)",
    org: {
      ...BASE,
      status: "ACTIVE",
      currentPeriodEnd: new Date(Date.now() + 3 * 86400e3).toISOString(),
      hasStripe: false,
    },
  },
];

export default function OrgBillingPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-screen bg-black px-6 py-8">
      <h1 className="text-xl font-extrabold text-white mb-1">
        Org billing card — state gallery
      </h1>
      <p className="text-[12px] text-ink-400 mb-6">
        The real OrgDashboard in its three billing-card moments. Buttons
        hit auth-gated APIs — states only, sessionless.
      </p>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8 items-start">
        {STATES.map(({ label, org }) => (
          <div key={label} className="max-w-[520px]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-500 mb-2">
              {label}
            </div>
            <OrgDashboard org={org} initialMembers={MEMBERS} />
          </div>
        ))}
      </div>
    </div>
  );
}
