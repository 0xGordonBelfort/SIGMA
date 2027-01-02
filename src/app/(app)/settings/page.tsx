// Settings page — redesigned 2026-05.
//
// Layout (top → bottom):
//   1. Header — large circular PFP, display name, @handle, email
//   2. Sigma Wallet — hero section with SOL + USDC balance cards,
//      Fund Wallet + View Address buttons (the most-used surface)
//   2b. Robinhood equities — where the link to the member's own Robinhood
//      account stands, and Connect (RobinhoodEquitiesCard). Only while that
//      link is switched on (src/lib/equities/linkSwitch.ts)
//   3. Membership — subscription, owned org affiliate programs,
//      worn affiliate badges (existing SubscriptionsPanel)
//   4. Founder Badge — only fully expanded for the founder; everyone
//      else gets a one-line explainer pointing at /orgs
//   5. Security & Account Access — email management inline + link
//      to the dedicated /settings/account sub-page for password,
//      sessions, etc.
//   6. Notifications — full prefs panel inline (existing component)
//   7. Privacy & Safety — link row to /settings/privacy
//   8. Accessibility, Display & Languages — link row to /settings/accessibility
//   9. Stream Setup — RTMP keys / multi-streaming (existing component,
//      anchored at #stream-setup so the LeftSidebar entry can deep-link)
//  10. Affiliate Program — referral code + lifetime earnings card
//  11. Additional Resources — link row to /settings/additional-resources
//
// Everything is dynamic per signed-in user. The wallet/profile reads
// come from the same Prisma + LiveKit data sources the previous
// settings page used; no schema changes.
//
// That is the desktop's. A phone has a page of its own at the same address
// (components/settings/phone), over the same hooks (SettingsPage, below).

import Link from "next/link";
import { Suspense } from "react";
import {
  ArrowUpRight,
  Bell,
  Eye,
  HelpCircle,
  Lock,
  Radio,
  Shield,
  Share2,
} from "lucide-react";
import { getAuthUser, getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { getCreatorRevenueDemo } from "@/lib/dashboard/demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { likelyPhone } from "@/lib/likelyPhone";
import { prisma } from "@/lib/prisma";
import { demoProfilePortfolio } from "@/lib/profile-demo";
import { sampleTeam } from "@/lib/rewards/audience";
import { referralLink } from "@/lib/appOrigin";
import { Avatar } from "@/components/ui/Avatar";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { SettingsPhone } from "@/components/settings/phone/SettingsPhone";
import { FOUNDER_EMAIL } from "@/lib/admin";
import { hasReferralProgramAccess } from "@/lib/referral";
import { referralMoney } from "@/lib/referralTrades";
import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_DURATION_LABEL,
} from "@/lib/referralProgram";

import { NotificationsSettings } from "./NotificationsSettings";
import { AffiliateShareCard } from "./AffiliateShareCard";
import { AccountEmailCard } from "./AccountEmailCard";
import { PasswordSessionsCard } from "./PasswordSessionsCard";
import { BlockedAccountsRow } from "./BlockedAccountsRow";
import { DeleteAccountRow } from "./DeleteAccountRow";
import { SubscriptionsPanel } from "./SubscriptionsPanel";
import { MatrixReturnBanner } from "./MatrixReturnBanner";
import { CreatorSubsCard } from "./CreatorSubsCard";
import { StreamSetupCard } from "./StreamSetupCard";
import { SigmaWalletSection } from "./SigmaWalletSection";
import { RobinhoodEquitiesCard } from "./RobinhoodEquitiesCard";
import { equitiesLinkState } from "@/lib/equities/linkState";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { FounderBadgeCard } from "./FounderBadgeCard";
import { SettingsSection } from "./SettingsSection";
import { SettingsModalCard } from "./SettingsModalCard";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { ownedOrgsOf, remindersOf, xHandleOf } from "./reads";
import type { NotifPrefs } from "./useNotifSettings";

export const dynamic = "force-dynamic";

// A browser that calls itself a phone's has the phone's page at any width,
// and none of the desktop's reads.
export default async function SettingsPage() {
  const onPhone = await likelyPhone();
  const phone = <OwnPhoneSettings />;
  return (
    <TwoLayouts
      desktop={onPhone ? phone : <DesktopSettings />}
      phone={phone}
      likelyPhone={onPhone}
    />
  );
}

type Viewer = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

const notifPrefsOf = (user: Viewer): NotifPrefs => ({
  notifLikes: (user as any).notifLikes ?? true,
  notifComments: (user as any).notifComments ?? true,
  notifReposts: (user as any).notifReposts ?? true,
  notifQuotes: (user as any).notifQuotes ?? true,
  notifMentions: (user as any).notifMentions ?? true,
  notifFollowsLive: (user as any).notifFollowsLive ?? true,
  notifNewFollower: (user as any).notifNewFollower ?? true,
});

async function OwnPhoneSettings() {
  const user = await getCurrentUser();
  if (!user) return null;
  const [demo, badges, xHandle, orgs, reminders] = await Promise.all([
    getDemoMode(),
    // A read of the badges that fails leaves the name without them, not the
    // reader without their settings.
    getBadgesForUsers([user.id]).catch(() => null),
    xHandleOf(user.id),
    ownedOrgsOf(user.id),
    remindersOf(user.id),
  ]);
  const sample = getCreatorRevenueDemo(demo);
  return (
    <SettingsPhone
      me={{
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        badges: badges?.get(user.id) ?? [],
      }}
      email={user.email}
      xHandle={xHandle}
      prefs={notifPrefsOf(user)}
      reminders={reminders}
      orgs={orgs}
      team={sample ? sampleTeam(sample.subscribers) : null}
      worthUsd={demoProfilePortfolio(user.username, demo)?.valueUsd ?? null}
    />
  );
}

async function DesktopSettings() {
  const user = await getCurrentUser();
  if (!user) return null;

  // Where the Robinhood equities link stands for this account (2b below),
  // decided here on the server from the live Supabase account: the same Auth
  // read the layout already made for this request (getAuthUser is cached).
  // Null while the link is switched off: nothing is read, and no card shows.
  const equitiesLink = equitiesLinkOn()
    ? equitiesLinkState((await getAuthUser())?.app_metadata)
    : null;

  // FOUNDER_EMAIL only — matches badges.ts, the one place the founder badge
  // renders. isAdminUser here gave every admin an upload that showed nowhere.
  const isFounder =
    !!FOUNDER_EMAIL && user.email.toLowerCase() === FOUNDER_EMAIL;

  /* ── Data fetches — same shape as the previous page so the
        existing components keep working unchanged. ────────────── */

  // Active / grace / past-due subscription so the membership panel
  // can render the right status banner.
  //
  // `kind` is NOT optional here. An ORG bookkeeping row is written against
  // the OWNER's userId (api/orgs/[slug]/checkout/usdc/route.ts:396), so
  // without this filter the $99 org row rendered as a personal $18 Sigma
  // Membership carrying the ORG's renewal date — and SubscriptionCard's
  // manage modal cancels BY THIS ROW ID, so "Cancel membership" stamped
  // canceledAt on the org's billing row. Every writer of a personal
  // membership sets GREEN_MATRIX (stripe/checkout, matrix/checkout,
  // solana/create, stripe-webhook), and every other reader filters on it —
  // api/me/subscriptions/route.ts:54, lib/badges.ts, the renewal crons.
  // This query was the outlier.
  const sub = await prisma.subscription.findFirst({
    where: {
      userId: user.id,
      kind: "GREEN_MATRIX",
      status: { in: ["ACTIVE", "GRACE_PERIOD", "PAST_DUE"] as any },
    },
    orderBy: { updatedAt: "desc" },
  });
  const subAny = sub as any;

  // Orgs the viewer OWNS — each row carries its current ACTIVE
  // team-member list so the panel can render avatars + a per-member
  // remove button.
  const ownedOrgs = await ownedOrgsOf(user.id);

  // Affiliate badges the viewer is WEARING (orgs they're in but don't
  // own). Free for the user — surfaced so they know who's sponsoring
  // their badge.
  const wornMemberships = await prisma.organizationMember.findMany({
    where: {
      userId: user.id,
      status: "ACTIVE",
      organization: { ownerId: { not: user.id } },
    },
    include: {
      organization: {
        select: {
          slug: true,
          name: true,
          badgeUrl: true,
          currentPeriodEnd: true,
        },
      },
    },
    orderBy: { addedAt: "desc" },
  });

  const earnings = await referralMoney(user.id);

  // Referral program entitlement — same source as the badges
  // (getBadgesForUsers): $18 Matrix subscription OR a $9 Delta seat.
  // Earnings above are NOT gated: a lapse pauses the perk, it never
  // erases money already earned.
  const referralAccess = await hasReferralProgramAccess(user.id);

  // Per-followee notification preferences ("reminders") so the
  // NotificationsSettings panel can render the live list.
  const reminders = await remindersOf(user.id);

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-8">
      {/* ── 1. HEADER — identity tile ─────────────────────────────
          Large circular PFP + display name + @handle + email.
          Sits flush at the top with no card chrome so the rest of
          the page reads as the settings beneath the user identity. */}
      <header className="flex items-center gap-4">
        <Avatar
          src={user.avatarUrl}
          alt={user.username}
          size={88}
          className="rounded-full ring-2 ring-ink-700 shrink-0"
        />
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-white truncate">
            {user.displayName ?? `@${user.username}`}
          </h1>
          <div className="text-sm text-ink-300 truncate">@{user.username}</div>
          <div className="text-[12px] text-ink-400 truncate mt-0.5">
            {user.email}
          </div>
        </div>
      </header>

      {/* ── 2. SIGMA WALLET — prominent hero section ──────────────
          We thread two things through:
            • `fallbackAddress` — the user's persisted wallet address
              from Prisma (Privy-managed `embeddedWalletAddress` first,
              legacy `walletAddress` as a backstop for older accounts).
            • `userId` — used as a deterministic seed when neither
              Privy nor Prisma has surfaced an address. Lets the
              section render a stable demo address so the buttons
              and modal always have something real to show, even on
              demo builds where Privy isn't fully wired and the
              user has never set a manual Solana address. */}
      <SigmaWalletSection
        fallbackAddress={
          (user as any).embeddedWalletAddress ?? user.walletAddress ?? null
        }
        userId={user.id}
      />

      {/* ── 2b. ROBINHOOD EQUITIES — the link to the member's own
          Robinhood account for stock trading: where it stands for an
          account that holds the authorization (the consent sheet's
          third row, ticked at a sign-in or on /consent), and Connect
          for whoever never ticked it (founder, 2026-12-21: "connect
          later from settings"). Free, like linking a wallet,
          so it sits under the wallet. The state is the server's
          (equitiesLink, above); the card only draws it and owns its
          own chrome. */}
      {equitiesLink ? <RobinhoodEquitiesCard initial={equitiesLink} /> : null}

      {/* ── 3. MEMBERSHIP ──────────────────────────────────────────
          Rendered inline (no SettingsSection wrapper) because the
          panel owns its own header + card chrome. Wrapping it in a
          SettingsSection would put cards inside cards and double up
          the heading. */}
      {/* Stripe checkout return flag (?matrix=…) — Suspense because it
          reads useSearchParams in a dynamic page. */}
      <Suspense fallback={null}>
        <MatrixReturnBanner />
      </Suspense>
      <SubscriptionsPanel
        membership={
          subAny
            ? {
                id: subAny.id,
                status: subAny.status,
                method: subAny.method,
                currentPeriodEndIso: subAny.currentPeriodEnd.toISOString(),
                gracePeriodEndsAtIso: subAny.gracePeriodEndsAt
                  ? subAny.gracePeriodEndsAt.toISOString()
                  : null,
              }
            : null
        }
        ownedOrgs={ownedOrgs}
        wornBadges={wornMemberships.map((m) => ({
          membershipId: m.id,
          org: {
            slug: m.organization.slug,
            name: m.organization.name,
            badgeUrl: m.organization.badgeUrl,
            currentPeriodEndIso: m.organization.currentPeriodEnd
              ? m.organization.currentPeriodEnd.toISOString()
              : null,
          },
          joinedAtIso: m.addedAt.toISOString(),
        }))}
      />

      {/* ── 3b. CREATOR SUBSCRIPTIONS — monetization card (phase 3).
          Client-fetching (GET /api/creator-subs/settings) and rendered
          inline like SubscriptionsPanel: the card owns its own chrome,
          entitlement/lock states included. */}
      <CreatorSubsCard />

      {/* ── 4. FOUNDER BADGE ─────────────────────────────────────
          Standalone card — visual content (the badge image upload),
          so it stays expanded inline rather than collapsing into a
          modal. Per the redesign brief: "Only Founder Badge should
          stay as a standalone card (because it's visual)." */}
      <SettingsSection
        title="Founder Badge"
        subtitle="A custom square graphic next to your byline. Founder only — organization owners get theirs through their org."
      >
        <FounderBadgeCard
          initialBadgeUrl={(user as any).founderBadgeUrl ?? null}
          isFounder={isFounder}
        />
      </SettingsSection>

      {/* ── 5+ MODAL CARDS ───────────────────────────────────────
          The remaining sections all collapse into a uniform card →
          full-screen modal pattern. This keeps the lower half of
          the page light and modern: every secondary section reads
          as a single tappable row with title + short description +
          chevron, opening into a dedicated sheet that owns its
          full content.

          Cards are stacked tighter than the standalone sections
          above (`space-y-2.5` instead of the page-level
          `space-y-8`) so they read as a connected card list rather
          than seven loose sections. */}
      <div className="space-y-2.5">
        {/* ── Security & Account Access ────────────────────────
            AccountEmailCard requests a confirmed email change.
            PasswordSessionsCard changes the password and signs out other
            devices (forgotten passwords: login → "Forgot password?"). */}
        <SettingsModalCard
          title="Security & Account Access"
          subtitle="Email, password, sessions, and account access."
          icon={<Shield size={16} />}
        >
          <div className="space-y-4">
            <AccountEmailCard initialEmail={user.email} />
            <PasswordSessionsCard />
            {/* Danger zone — keep this row LAST in the section. Opens a
                typed-handle confirm modal, then POSTs /api/me/delete. */}
            <DeleteAccountRow username={user.username} />
          </div>
        </SettingsModalCard>

        {/* ── Notifications ────────────────────────────────────
            Fully functional — NotificationsSettings is wired to the
            user's notification prefs API and the per-followee
            reminders list. No dead links here. */}
        <SettingsModalCard
          // Required for the hash auto-open (SettingsModalCard.tsx:80-86).
          // ProfileHeader's bell menu links to /settings#reminders, and
          // <section id="reminders"> only exists INSIDE the open modal — so
          // without an id here that link dropped the user at the top of
          // Settings with nothing opened and nothing to scroll to.
          id="reminders"
          title="Notifications"
          subtitle="Choose which alerts you receive and from whom."
          icon={<Bell size={16} />}
        >
          <NotificationsSettings
            prefs={notifPrefsOf(user)}
            reminders={reminders}
          />
        </SettingsModalCard>

        {/* ── Privacy & Safety ─────────────────────────────────
            "Blocked accounts" is live (BlockedAccountsRow opens the
            block-list modal). The remaining sub-controls aren't
            built yet — each row gets a specific status tag + an
            action-oriented subtitle so the modal reads as a
            roadmap, not a stub. "Your data" is a real mailto so
            users can request a copy of their data; in-product
            deletion lives under Security & Account Access. */}
        <SettingsModalCard
          title="Privacy & Safety"
          subtitle="Control what you see, who can engage, and how Sigma handles your data."
          icon={<Lock size={16} />}
        >
          <div className="space-y-2.5">
            <ModalComingSoonRow
              title="Who can reply to your posts"
              subtitle="Limit replies to everyone, accounts you follow, or only people you mention in a post."
              tag="In development"
              Icon={Lock}
            />
            <BlockedAccountsRow />
            <ModalComingSoonRow
              title="Muted words & spaces"
              subtitle="Filter your feed and live rooms to hide posts and spaces containing words you'd rather not see."
              tag="Beta soon"
              Icon={Lock}
            />
            <ModalLinkRow
              href="mailto:privacy@sigma.app?subject=Data%20request%20%E2%80%94%20Sigma"
              title="Your data"
              subtitle="Request a downloadable copy of your account data or ask us to permanently delete it."
              Icon={Lock}
            />
          </div>
        </SettingsModalCard>

        {/* ── Accessibility, Display & Languages ───────────────
            None of the sub-controls have backing pages yet — each
            row gets a specific tag and a subtitle that describes
            the actual feature so the modal feels like a published
            product roadmap rather than a placeholder. */}
        <SettingsModalCard
          title="Accessibility, Display & Languages"
          subtitle="Customize how Sigma looks, sounds, and reads."
          icon={<Eye size={16} />}
          deskOnly
        >
          <div className="space-y-2.5">
            <ModalComingSoonRow
              title="Display"
              subtitle="Pick your font size, raise color contrast, and switch between cozy and compact layout density."
              tag="In development"
              Icon={Eye}
            />
            <ModalComingSoonRow
              title="Reduced motion"
              subtitle="Cut down on animations, parallax effects, and auto-playing video for a calmer feed."
              tag="In development"
              Icon={Eye}
            />
            <ModalComingSoonRow
              title="Captions & transcripts"
              subtitle="Auto-generated captions for every live space, plus searchable transcripts after a stream ends."
              tag="Beta soon"
              Icon={Eye}
            />
            <ModalComingSoonRow
              title="Language"
              subtitle="Set the interface language and toggle on-tap translation for posts and live captions."
              tag="In development"
              Icon={Eye}
            />
          </div>
        </SettingsModalCard>

        {/* ── Stream Setup ───────────────────────────────────────
            NOT functional yet: no ingest service issues RTMP keys, so
            StreamSetupCard says so (its derived key renders only in demo
            mode) and the subtitle says "coming soon" instead of
            promising multi-platform fan-out. The
            `id="stream-setup"` lets the LeftSidebar's
            `/settings#stream-setup` deep-link auto-open the modal. */}
        <SettingsModalCard
          id="stream-setup"
          title="Stream Setup"
          subtitle="Coming soon — stream into Sigma from OBS or Streamlabs."
          icon={<Radio size={16} />}
          deskOnly
        >
          <StreamSetupCard userId={user.id} />
        </SettingsModalCard>

        {/* ── Affiliate Program ────────────────────────────────
            Fully functional — AffiliateShareCard renders the user's
            real referral code, share URL, and lifetime earnings. */}
        <SettingsModalCard
          title="Affiliate Program"
          /* NOT "forever": how long the program runs is not promised. The
             clause after the rate is the single exported
             REFERRAL_DURATION_LABEL, so this can't drift from the other three
             surfaces that say the same; since 2026-12-23 it says the referrer
             needs no subscription of their own. */
          subtitle={`Earn ${REFERRAL_SUB_PCT_MATRIX}% of every payment from accounts you refer, ${REFERRAL_DURATION_LABEL}.`}
          icon={<Share2 size={16} />}
        >
          {/* The code is withheld server-side unless the viewer holds the
              $18 Matrix subscription or a $9 Delta seat — never render a
              code the payout writers would refuse to pay on. */}
          <AffiliateShareCard
            referralCode={referralAccess ? user.referralCode : null}
            // Built from NEXT_PUBLIC_APP_URL like the other three sites that
            // hand out this link — (app)/layout.tsx:262, referrals/page.tsx:148
            // and api/wallet/referrals-summary/route.ts:57. The hardcoded
            // sigma.app host meant that on beta (and on localhost) this card
            // and its "Share to Timeline" body published a link to a DIFFERENT
            // host than the nav pill, so the ?ref= was never attributed.
            referralUrl={
              referralAccess && user.referralCode
                ? await referralLink(user.referralCode)
                : null
            }
            lifetimeEarningsCents={earnings.paid}
            programAccess={referralAccess}
          />
        </SettingsModalCard>

        {/* ── Additional Resources ─────────────────────────────
            Every row here is a real, working destination:
              • "Help & support" → /support, which lists the real
                contact addresses (one domain: sigma.app). It used to
                promise searchable guides that don't exist.
              • "Terms of Service" → /terms (a real page rendering
                a plain-English summary of the TOS).
              • "Privacy Policy" → /settings/privacy (the policy
                page that already existed in the app).
              • "Contact Sigma" → mailto:support@sigma.app, opens
                the user's mail client.
            No Coming Soon rows in this modal — every entry leads
            somewhere real. */}
        <SettingsModalCard
          title="Additional Resources"
          subtitle="Help, terms of service, support, and contact."
          icon={<HelpCircle size={16} />}
        >
          <div className="space-y-2.5">
            <ModalLinkRow
              href="/support"
              title="Help & support"
              subtitle={
                <PhoneWords
                  desk="Guides aren't published yet — every way to reach the team, in one place."
                  phone="Every way to reach the team, in one place."
                />
              }
              Icon={HelpCircle}
            />
            <ModalLinkRow
              href="/terms"
              title="Terms of Service"
              subtitle="The rules that govern your use of Sigma — written in plain English."
              Icon={HelpCircle}
            />
            <ModalLinkRow
              href="/settings/privacy"
              title="Privacy Policy"
              subtitle="How Sigma uses your microphone, camera, and account data."
              Icon={HelpCircle}
            />
            <ModalLinkRow
              href="mailto:support@sigma.app?subject=Sigma%20support%20request"
              title="Contact Sigma"
              subtitle="Reach support, report a bug, or send product feedback."
              Icon={HelpCircle}
            />
          </div>
        </SettingsModalCard>
      </div>

      {/* Tiny bottom spacer so the last section doesn't sit flush
          against any future floating chrome. */}
      <div className="h-4" aria-hidden />
    </div>
  );
}

/* ─── ModalLinkRow ──────────────────────────────────────────────────
 *
 * A compact link row used INSIDE SettingsModalCard modals to render
 * a list of sub-options (e.g. the Privacy modal lists "Blocked
 * accounts", "Muted words", etc.). Visually quieter than the outer
 * SettingsModalCard trigger so the modal body reads as a related
 * cluster rather than a stack of identical-weight cards.
 *
 * Anatomy: small icon on the left, title + one-line subtitle in the
 * middle, ↗ arrow on the right (we use ArrowUpRight rather than
 * ChevronRight to signal "this navigates away from the modal" vs the
 * outer cards' ChevronRight which signals "this opens something").
 *
 * Kept inline in this file because it's only used here and inlining
 * keeps the page composition readable. If a third caller emerges
 * we'll lift it to its own module.
 */
function ModalLinkRow({
  href,
  title,
  subtitle,
  Icon,
}: {
  href: string;
  title: string;
  subtitle: React.ReactNode;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 px-3.5 py-3 rounded-xl border border-ink-700/80 bg-ink-900/40 hover:bg-ink-800/60 hover:border-ink-600 transition"
    >
      <span className="h-9 w-9 shrink-0 rounded-full border border-ink-700 bg-ink-800 inline-flex items-center justify-center">
        <Icon size={14} className="text-ink-100" />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[14px] font-bold text-white">{title}</span>
        <span className="block text-[12px] text-ink-400 truncate">
          {subtitle}
        </span>
      </span>
      <ArrowUpRight size={15} className="text-ink-400 shrink-0" aria-hidden />
    </Link>
  );
}

/* ─── ModalComingSoonRow ────────────────────────────────────────────
 *
 * Same shape as ModalLinkRow but non-interactive — used wherever a
 * sub-page hasn't been built yet. The row is intentionally NOT a
 * link or button: tapping it does nothing, so the user can't dead-
 * end on a 404.
 *
 * Visual style is full-color and intentional, not a greyed-out
 * stub: same icon weight, same title color, same border. The only
 * status signal is a small green dot + a per-row `tag` (e.g.
 * "In development", "Beta soon", "Rolling out") on the right.
 * Rows must always be paired with a descriptive `subtitle` that
 * explains what the section will DO when it ships — no row should
 * read as a placeholder.
 *
 * A phone shows none of these rows: every row there opens something.
 */
function ModalComingSoonRow({
  title,
  subtitle,
  tag = "In development",
  Icon,
}: {
  title: string;
  subtitle: string;
  /** Short status word(s) shown on the right of the row. Defaults
   *  to "In development" but callers should pass a more specific
   *  label whenever appropriate ("Beta soon", "Rolling out",
   *  "Private beta", etc.) so the rows don't all read identically. */
  tag?: string;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return (
    <div
      className="flex max-lg:hidden items-center gap-3 px-3.5 py-3 rounded-xl border border-ink-700/80 bg-ink-900/40"
      aria-disabled="true"
    >
      <span className="h-9 w-9 shrink-0 rounded-full border border-ink-700 bg-ink-800 inline-flex items-center justify-center">
        <Icon size={14} className="text-ink-100" />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[14px] font-bold text-white">
          {title}
        </span>
        <span className="block text-[12px] text-ink-400 truncate">
          {subtitle}
        </span>
      </span>
      {/* Status indicator — small green dot + label. Lighter weight
          than a full pill so the row reads as a real product entry
          with a quiet "we're working on it" sidenote, rather than
          a stubby placeholder. */}
      <span className="shrink-0 inline-flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(74,222,128,0.6)]" />
        <span className="text-[11px] font-bold text-ink-300">{tag}</span>
      </span>
    </div>
  );
}
