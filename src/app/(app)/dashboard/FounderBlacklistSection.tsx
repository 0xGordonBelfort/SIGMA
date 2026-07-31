// Founder-only tools block appended to the bottom of /dashboard.
//
// PURPOSE: let the founder reserve partner / business handles (@visa, @apple,
// a launch partner's brand) BEFORE a squatter or scammer claims them. Nothing
// new is built here — the whole feature already exists:
//
//   · model BlacklistedHandle          (prisma/schema.prisma)
//   · GET/POST /api/admin/blacklist    + DELETE /api/admin/blacklist/[id]
//   · HandleBlacklistManager           (the working manager UI, /admin)
//   · validateHandleFull()             (src/lib/handle-validation.ts) — already
//     consulted by PATCH /api/me, /api/users/check-handle, signup and the
//     bootstrap path, so anything reserved here is enforced app-wide the
//     moment it is added.
//
// This file is a SURFACING layer only. It IMPORTS the existing manager rather
// than copying it, so the dashboard and /admin can never drift apart — one
// component, two mount points. (The manager is import-safe: it is a plain
// "use client" component whose only dependencies are react, lucide-react, the
// shared ui/Card|Button|Input primitives and formatRelative. It makes no
// assumption about the admin route or layout.)
//
// SECURITY: this component performs NO gate of its own. The caller
// (dashboard/page.tsx) gates it server-side with isAdminUser(), and the three
// API routes independently enforce requireAdmin() — so hiding this section is
// a UX nicety, not the security boundary. Verified signed-out: GET, POST and
// DELETE all return 403 FORBIDDEN.
//
// Visual grammar follows the dashboard (ink well + ink-700/800 hairlines) via
// the shared CollapsibleCard, not the admin page's chrome. Collapsed by
// default for the same reason the admin ToolsDrawer collapses its sections:
// the manager's fetch effect only fires once the founder actually opens it,
// so an ordinary dashboard load costs nothing.
import { ShieldAlert } from "lucide-react";
import { CollapsibleCard } from "../admin/_components/CollapsibleCard";
import { HandleBlacklistManager } from "../admin/HandleBlacklistManager";

export function FounderBlacklistSection() {
  return (
    <section className="mx-auto mt-8 max-w-[1600px]">
      <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-ink-500">
        <ShieldAlert size={13} />
        Founder tools
        <span className="rounded-full border border-ink-700 bg-ink-900/60 px-2 py-px text-[9px] tracking-wider text-ink-400">
          Only visible to you
        </span>
      </div>
      <CollapsibleCard
        title="Reserved handles"
        subtitle="Hold partner and business handles before someone else claims them. Reserving a handle blocks it at signup and on every profile rename, immediately."
      >
        <HandleBlacklistManager />
      </CollapsibleCard>
    </section>
  );
}
