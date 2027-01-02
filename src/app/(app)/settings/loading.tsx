// Instant fallback for /settings. Next.js renders this synchronously as
// the Suspense fallback while page.tsx fetches the subscription, owned
// orgs (+ members) and worn affiliate badges.
//
// Why it exists: the page is force-dynamic, so without a loading.tsx the
// gear click leaves the previous screen frozen until Prisma resolves.
// Mirrors the real page silhouette inside the same max-w-2xl column:
// identity header (88px circular PFP + name/@handle/email lines), the
// Sigma Wallet hero card, then a stack of section cards.
//
// There is no settings/layout.tsx, so this single boundary also covers
// the sub-pages (/settings/privacy, /settings/wallet) — checked; they
// share the same narrow-column card-stack silhouette.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
// A phone waits on its own page's top (components/settings/phone).

import { SettingsWaiting } from "@/components/settings/phone/SettingsWaiting";

/** One collapsed section-card placeholder — title + subtitle lines inside
 *  the same rounded-2xl bordered card chrome the real sections use. */
function SectionCardSkeleton() {
  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900 p-5 space-y-2.5">
      <div className="h-4 w-40 rounded-full bg-ink-800" />
      <div className="h-3 w-3/4 rounded-full bg-ink-800" />
    </div>
  );
}

export default function SettingsLoading() {
  return (
    <SettingsWaiting>
      <DesktopWaiting />
    </SettingsWaiting>
  );
}

function DesktopWaiting() {
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-8 animate-pulse">
      {/* ── Identity header — same 88px circular PFP + text stack. ── */}
      <header className="flex items-center gap-4">
        <div className="h-[88px] w-[88px] shrink-0 rounded-full bg-ink-800 ring-2 ring-ink-700" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="h-5 w-44 rounded-full bg-ink-800" />
          <div className="h-3.5 w-28 rounded-full bg-ink-800" />
          <div className="h-3 w-52 rounded-full bg-ink-800" />
        </div>
      </header>

      {/* ── Sigma Wallet hero — tall card with two balance tiles. ── */}
      <div className="rounded-2xl border border-ink-700 bg-ink-900 p-5 space-y-4">
        <div className="h-4 w-32 rounded-full bg-ink-800" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-20 rounded-xl bg-ink-800" />
          <div className="h-20 rounded-xl bg-ink-800" />
        </div>
        <div className="flex gap-2">
          <div className="h-10 w-32 rounded-full bg-ink-800" />
          <div className="h-10 w-32 rounded-full bg-ink-800" />
        </div>
      </div>

      {/* ── Section cards — membership, badge, security, notifications… ── */}
      <SectionCardSkeleton />
      <SectionCardSkeleton />
      <SectionCardSkeleton />
      <SectionCardSkeleton />

      <span className="sr-only">Loading settings…</span>
    </div>
  );
}
