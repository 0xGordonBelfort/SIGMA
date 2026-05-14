"use client";

// Settings → Membership panel.
//
// Stacks every paid subscription the viewer has on Sigma as full,
// sibling cards — symmetrical chrome so the user sees them as a
// unified "things you're paying for" list:
//
//   1. Sigma Membership card — $18/month  (always shown; renders the
//      premium Upgrade-to-Sigma state when no active sub exists)
//   2. One Organization card per owned org — $99/month  (only when
//      the user owns one or more orgs)
//
// Below the cards, a smaller "Affiliate badges you wear" section
// surfaces orgs the viewer is a MEMBER of (free to them, paid by
// the org owner). These don't get the full card treatment because
// the user isn't paying for them — they're informational.
//
// Heavy management (member CRUD, billing portal) lives in
// /orgs/[slug]/dashboard. The cards here surface the essentials —
// name, price, renewal date, status — and link out for the rest.

import Link from "next/link";
import {
  Crown,
  Globe,
  Plus,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  Users,
  Wallet,
  CheckCircle2,
} from "lucide-react";
import {
  SubscriptionCard,
  type SubscriptionStatus,
  type SubscriptionMethod,
} from "./SubscriptionCard";
import {
  formatUsd,
  isMobileAppPlatform,
  priceLabelMonthly,
  priceUsd,
} from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";

interface OrgMemberRow {
  id: string;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  addedAtIso: string;
}

export interface OwnedOrg {
  id: string;
  slug: string;
  name: string;
  badgeUrl: string | null;
  status: "PENDING_PAYMENT" | "ACTIVE" | "CANCELED" | "EXPIRED" | string;
  currentPeriodEndIso: string | null;
  members: OrgMemberRow[];
}

export interface WornBadge {
  membershipId: string;
  org: {
    slug: string;
    name: string;
    badgeUrl: string | null;
    /** Org's next billing date — surfaced on the wearer's row so they
     *  know when to expect any change to their badge state. */
    currentPeriodEndIso: string | null;
  };
  joinedAtIso: string;
}

export function SubscriptionsPanel({
  membership,
  ownedOrgs,
  wornBadges,
}: {
  membership: {
    id: string;
    status: SubscriptionStatus;
    method: SubscriptionMethod;
    currentPeriodEndIso: string;
    gracePeriodEndsAtIso: string | null;
  } | null;
  ownedOrgs: OwnedOrg[];
  wornBadges: WornBadge[];
}) {
  const platform = usePlatform();
  const showMobileUpsell = isMobileAppPlatform(platform);

  return (
    <section
      aria-labelledby="membership-heading"
      className="space-y-6"
    >
      {/* Section heading lockup — same scale + tone as the Sigma
          Wallet hero above. The panel owns its own header so the
          page's outer SettingsSection wrapper can be skipped (no
          double-card chrome). */}
      <header>
        <h2
          id="membership-heading"
          className="text-lg font-extrabold tracking-tight text-white"
        >
          Membership
        </h2>
        <p className="text-[13px] text-ink-400 leading-relaxed mt-0.5">
          Your Sigma subscription and any organizations you're paying for.
        </p>
      </header>

      {/* Mobile-app upsell — only shown to iOS / Android wrapper users.
          Mirrors the wording from MOBILE_UPSELL_MESSAGE so the App
          Store reviewers see consistent disclosure across surfaces. */}
      {showMobileUpsell && <MobileUpsellBanner />}

      {/* ── Subscription cards ─────────────────────────────────────
          Sigma Membership first (always present — either active or
          upgrade), then one Organization card per owned org. They
          share the same chrome so the user reads them as a single
          stack of "subscriptions you're paying for". */}
      <div className="space-y-3">
        <SubscriptionCard subscription={membership} />
        {ownedOrgs.map((org) => (
          <OrganizationCard key={org.id} org={org} platform={platform} />
        ))}
      </div>

      {/* ── Affiliate badges you wear ──────────────────────────────
          Free-to-the-user org memberships. Smaller chrome so they
          read as informational, not billing. Only renders when the
          user actually wears at least one. */}
      {wornBadges.length > 0 && (
        <section>
          <header className="mb-2.5">
            <div className="text-[13px] font-extrabold text-white">
              Affiliate badges you wear
            </div>
            <p className="text-[12px] text-ink-400 leading-relaxed">
              Free for you. The org owner pays to keep your badge active.
            </p>
          </header>
          <div className="space-y-2">
            {wornBadges.map((b) => (
              <WornBadgeRow key={b.membershipId} badge={b} />
            ))}
          </div>
        </section>
      )}
    </section>
  );
}

/* ─── Organization subscription card ────────────────────────────── */

function OrganizationCard({
  org,
  platform,
}: {
  org: OwnedOrg;
  platform: ReturnType<typeof usePlatform>;
}) {
  const seatCount = org.members.length;
  const baseMonthly = priceUsd("orgBaseMonthly", platform);
  const monthly =
    baseMonthly + priceUsd("orgPerSeatMonthly", platform) * seatCount;

  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-5 py-5 space-y-4">
      {/* Header — org badge + "Organization" + price on the left,
          status pill on the right. The badge image plays the same
          role here that the SigmaMark plays on the Sigma Membership
          card — visual identity for the subscription. */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="shrink-0 mt-0.5">
            <BadgeLogo url={org.badgeUrl} alt={org.name} size={36} />
          </span>
          <div className="min-w-0">
            <div className="text-[16px] font-extrabold text-white tracking-tight inline-flex items-center gap-1.5">
              Organization
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-amber-400/40 bg-amber-400/10 text-amber-300 text-[10px] font-extrabold uppercase tracking-wider">
                <Crown size={9} />
                Owner
              </span>
            </div>
            <div className="text-[14px] text-ink-300 mt-0.5">
              {formatUsd(baseMonthly)} / month
              {seatCount > 0 && (
                <span className="text-ink-500">
                  {" "}
                  · ${monthly.toLocaleString()} with {seatCount}{" "}
                  {seatCount === 1 ? "seat" : "seats"}
                </span>
              )}
            </div>
          </div>
        </div>
        <OrgStatusPill status={org.status} />
      </div>

      {/* Detail rows — Organization name + Renews on + Team members.
          Same block as the Sigma Membership card's "Renews on" /
          "Payment method" rows so the two cards read as a matched
          set. */}
      <div className="border-t border-ink-700/70 pt-3 space-y-2">
        <DetailRow
          label="Organization"
          value={
            <Link
              href={`/orgs/${org.slug}`}
              className="text-white font-semibold hover:underline"
            >
              {org.name}
            </Link>
          }
        />
        {org.currentPeriodEndIso && (
          <DetailRow
            label="Renews on"
            value={formatDate(org.currentPeriodEndIso)}
          />
        )}
        <DetailRow
          label="Team members"
          value={
            <span className="inline-flex items-center gap-1.5">
              <Users size={13} className="text-ink-400" />
              {seatCount}
            </span>
          }
        />
      </div>

      {/* Manage button — drops the user into the org dashboard, where
          the full member CRUD + billing portal live. Org subs always
          go through Stripe (per the schema) so we use the standard
          "Manage Subscription" label here, not "Manage Wallet". */}
      <Link
        href={`/orgs/${org.slug}/dashboard`}
        className="w-full inline-flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-600 hover:border-white text-white text-[13px] font-bold transition"
      >
        <SettingsIcon size={14} />
        Manage Subscription
      </Link>
    </div>
  );
}

/* ─── Worn badge row — quiet, informational ──────────────────────── */

function WornBadgeRow({ badge }: { badge: WornBadge }) {
  return (
    <Link
      href={`/orgs/${badge.org.slug}`}
      className="group block rounded-xl border border-ink-700 bg-ink-900/40 hover:bg-ink-800/50 hover:border-ink-500 transition px-3.5 py-3"
    >
      <div className="flex items-center gap-3">
        <BadgeLogo url={badge.org.badgeUrl} alt={badge.org.name} size={36} />
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-bold text-white truncate inline-flex items-center gap-1.5">
            <ShieldCheck
              size={13}
              className="text-yellow-300 shrink-0"
              aria-hidden
            />
            {badge.org.name}
          </div>
          <div className="text-[11px] text-ink-400">
            <span className="font-semibold text-ink-300">Free badge</span>
            <span aria-hidden> · </span>
            sponsored by org
          </div>
        </div>
        <span className="shrink-0 text-[11px] text-ink-300 group-hover:text-white transition font-bold">
          View →
        </span>
      </div>
    </Link>
  );
}

/* ─── Empty state (currently unused; kept for the no-org scenario
       if the panel ever needs to surface it explicitly) ─────────── */

export function NoOrgSubscriptionsHint() {
  return (
    <div className="rounded-2xl border border-dashed border-ink-700 bg-ink-900/20 px-5 py-5 text-center space-y-3">
      <div className="inline-flex items-center justify-center h-10 w-10 rounded-full border border-ink-700 bg-ink-800 mx-auto">
        <Shield size={16} className="text-ink-300" />
      </div>
      <div className="space-y-1">
        <div className="text-[14px] font-bold text-white">
          No organization yet
        </div>
        <p className="text-[12px] text-ink-400 leading-relaxed max-w-[40ch] mx-auto">
          Create an organization to launch an affiliate program and unlock
          founder tools.
        </p>
      </div>
      <Link
        href="/orgs/new"
        className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full border border-white text-white text-[12px] font-bold hover:bg-white hover:text-black transition"
      >
        <Plus size={13} />
        Create an organization
      </Link>
    </div>
  );
}

/* ─── Mobile upsell ─────────────────────────────────────────────── */

function MobileUpsellBanner() {
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/70 px-4 py-3 flex items-start gap-3">
      <Globe size={16} className="text-ink-200 mt-0.5 shrink-0" />
      <div className="text-[12px] leading-relaxed text-ink-200 space-y-1">
        <div>
          Subscribe with USDC on the website for{" "}
          <span className="font-bold text-white">$18/month</span>.
        </div>
        <div className="text-ink-300">
          Mobile price is{" "}
          <span className="font-bold text-white">$26.99</span> to cover
          Apple/Google fees.
        </div>
      </div>
    </div>
  );
}

/* ─── Helpers ────────────────────────────────────────────────────── */

function BadgeLogo({
  url,
  alt,
  size = 36,
}: {
  url: string | null;
  alt: string;
  size?: number;
}) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={`${alt} badge`}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="rounded-xl object-cover ring-1 ring-ink-600"
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-xl bg-ink-800 border border-ink-600 inline-flex items-center justify-center"
    >
      <Shield size={size * 0.4} className="text-ink-400" />
    </div>
  );
}

/**
 * Reusable detail row mirrored from SubscriptionCard so the two cards
 * have identical row chrome (label-left, value-right). Kept inline in
 * this file so SubscriptionsPanel doesn't need to import private
 * helpers from SubscriptionCard.
 */
function DetailRow({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between text-sm gap-3">
      <span className="text-ink-400">{label}</span>
      <span className="text-white font-semibold text-right">{value}</span>
    </div>
  );
}

/**
 * Status pill sized + styled to match the SubscriptionCard's pill so
 * the org card's right-side header chip lands at the same visual
 * weight. Only the ACTIVE state gets a green check + emerald palette;
 * other states fall through to neutral colors with their label text.
 */
function OrgStatusPill({ status }: { status: string }) {
  if (status === "ACTIVE") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-[11px] font-extrabold uppercase tracking-wider">
        <CheckCircle2 size={13} className="text-emerald-400" />
        Active
      </span>
    );
  }
  if (status === "PENDING_PAYMENT") {
    return (
      <span className="shrink-0 inline-flex items-center px-2.5 py-1 rounded-full border border-amber-400/60 bg-amber-400/10 text-amber-300 text-[11px] font-extrabold uppercase tracking-wider">
        Pending payment
      </span>
    );
  }
  return (
    <span className="shrink-0 inline-flex items-center px-2.5 py-1 rounded-full border border-ink-500 bg-ink-800 text-ink-300 text-[11px] font-extrabold uppercase tracking-wider">
      {status === "CANCELED" ? "Canceled" : status === "EXPIRED" ? "Expired" : status}
    </span>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
