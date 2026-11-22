// Founder-only tools, appended to the bottom of /dashboard.
//
// WHY THIS EXISTS. The Dashboard button in the left-nav wallet bubble is where
// the founder goes looking for founder controls, and until now it landed on a
// page that had exactly ONE of them (reserved handles). The other three —
// organization badges, badge artwork, account blacklisting — were only ever
// reachable through /admin → "Tools", which is a different page behind a
// different entry point in the settings gear menu. Hence "the dashboard button
// does nothing": it navigated correctly and arrived somewhere that did not
// have what was being looked for.
//
// NOTHING NEW IS BUILT HERE. Every feature below already exists, works, and is
// enforced server-side; this file is a SURFACING layer that imports the same
// managers /admin mounts, so the two can never drift apart — one component,
// two mount points. (This file was FounderBlacklistSection until it grew past
// the blacklist; renamed rather than left with a name that described a
// quarter of its contents.)
//
//   Reserved handles      BlacklistedHandle · GET/POST /api/admin/blacklist ·
//                         DELETE /api/admin/blacklist/[id] · enforced app-wide
//                         by validateHandleFull() at signup, PATCH /api/me and
//                         /api/users/check-handle the moment a handle is added.
//   Organization badges   OrgWhitelistEntry · GET/POST /api/admin/org-whitelist
//                         · DELETE /api/admin/org-whitelist/[id].
//   Platform Δ badges     PlatformDeltaBadge/Grant · GET/POST
//                         /api/admin/platform-delta · DELETE /[id] ·
//                         PUT /api/admin/platform-delta/badge, with artwork
//                         uploaded through POST /api/upload/org-badge.
//   Accounts              GET /api/admin/users/search · PATCH/DELETE
//                         /api/admin/users/[id] (freeze, unfreeze, delete).
//   Beta Whitelist        PerpsBuilderWhitelist · GET/POST
//                         /api/admin/perps-whitelist · PATCH /[id]; read by
//                         GET /api/perps/eligibility (the Perps region fence).
//
// ⚠️ "PHOTO CHANGES" IS SURFACED AS BADGE ARTWORK, AND THAT MAY NOT BE THE WHOLE
// ASK. Three different things in this codebase could answer to it: the Δ/org
// BADGE image (here, via PlatformDeltaManager); the founder's OWN badge
// graphic (already on /settings, FounderBadgeCard + /api/upload/founder-badge);
// and changing ANOTHER USER'S avatar, which has no admin surface and no API —
// /api/upload/avatar writes the caller's own. The first is the one that is
// plainly a founder tool, so it is the one mounted. If the third is what was
// meant, that is a new endpoint, not a wiring job.
//
// SECURITY: this component performs NO gate of its own. The caller
// (dashboard/page.tsx) gates it server-side with isAdminUser(), and every API
// route above independently enforces requireAdmin() — so hiding this section
// is a UX nicety, not the security boundary.
//
// PERFORMANCE: every card is COLLAPSED BY DEFAULT, deliberately. Each manager
// fetches on mount, so an ordinary dashboard load must not pay for four admin
// queries nobody asked for; CollapsibleCard does not render its children until
// opened. This is the same reason the admin ToolsDrawer collapses its sections.
import { Building2, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { CollapsibleCard } from "../admin/_components/CollapsibleCard";
import { HandleBlacklistManager } from "../admin/HandleBlacklistManager";
import { OrgWhitelistManager } from "../admin/OrgWhitelistManager";
import { PlatformDeltaManager } from "../admin/PlatformDeltaManager";
import { UserManager } from "../admin/UserManager";
import { BetaWhitelistManager } from "../admin/BetaWhitelistManager";

export function FounderToolsSection() {
  return (
    <section className="mx-auto mt-8 max-w-[1600px]">
      <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-ink-500">
        <ShieldAlert size={13} />
        Founder tools
        <span className="rounded-full border border-ink-700 bg-ink-900/60 px-2 py-px text-[9px] tracking-wider text-ink-400">
          Only visible to you
        </span>
      </div>

      <div className="space-y-3">
        <CollapsibleCard
          title="Reserved handles"
          subtitle="Hold partner and business handles before someone else claims them. Reserving a handle blocks it at signup and on every profile rename, immediately."
        >
          <HandleBlacklistManager />
        </CollapsibleCard>

        <CollapsibleCard
          title="Organization badges"
          subtitle="Whitelist the organizations allowed to buy a badge. An entry here is what lets that org check out and have its mark render on its members."
        >
          <OrgWhitelistManager />
        </CollapsibleCard>

        <CollapsibleCard
          title="Platform Δ badges"
          subtitle="Grant the platform Δ to an account, and set the artwork it renders. Badge images upload here; the grant is what puts the mark beside a handle."
        >
          <PlatformDeltaManager />
        </CollapsibleCard>

        <CollapsibleCard
          title="Accounts"
          subtitle="Find an account and freeze it, unfreeze it, or delete it. Freezing is the reversible one — it blocks the session without destroying the record."
        >
          <UserManager />
        </CollapsibleCard>

        {/* Perps Beta Whitelist: GET/POST /api/admin/perps-whitelist ·
            PATCH /api/admin/perps-whitelist/[id] (soft revoke / re-add). The
            same manager the /admin Tools drawer mounts. */}
        <CollapsibleCard title="Beta Whitelist">
          <BetaWhitelistManager />
        </CollapsibleCard>
      </div>

      {/* The two tools NOT surfaced here — discount codes and the merch
          catalog — are commerce administration rather than founder identity
          controls, and both are longer-lived workflows better suited to the
          full-width admin page. Linked rather than duplicated so there is one
          obvious door to them. */}
      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-500">
        <Building2 size={12} aria-hidden />
        Discount codes and the merch catalog live on the{" "}
        <Link
          href="/admin"
          className="font-semibold text-ink-300 underline decoration-ink-600 underline-offset-2 transition hover:text-white"
        >
          founder dashboard
        </Link>
        .
      </p>
    </section>
  );
}
