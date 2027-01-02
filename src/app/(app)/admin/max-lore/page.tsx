// /admin/max-lore — dedicated admin page for editing Max AI's Core Lore.
//
// Server-rendered admin gate + a small intro panel, then mounts the
// MaxLoreManager client component which owns all the list / editor
// state. Separating the page (server) from the manager (client) is
// the standard pattern across this admin: keeps secret-bearing code
// off the client bundle and gives the manager a clean prop surface.
//
// Why a dedicated route rather than inlining on /admin? The lore
// editor is rich enough (filters, search, inline editor with several
// fields) that putting it on the already-busy /admin dashboard would
// crowd the surface. Linking to it from the dashboard keeps the main
// page focused on day-to-day moderation while giving lore curation
// its own canvas.

import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { MaxAvatar } from "@/components/max/MaxAvatar";
import { MaxLoreManager } from "./MaxLoreManager";
import { ChevronLeft } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function MaxLorePage() {
  const me = await getCurrentUser();
  if (!isAdminUser(me)) redirect("/feed");

  return (
    <div className="max-w-4xl mx-auto pb-16">
      {/* Top breadcrumb-style row — quick way back to the admin
          dashboard for admins switching between surfaces. */}
      <Link
        href="/admin"
        className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-white transition mb-3"
      >
        <ChevronLeft size={14} />
        Back to Admin
      </Link>

      <div className="flex items-start gap-4 mb-2">
        <MaxAvatar size={56} glow breathing />
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-white leading-tight">
            Maxx AI · Core Lore
          </h1>
          <p className="text-sm text-ink-300 mt-1 leading-snug">
            The permanent knowledge base Maxx draws on when answering
            questions. Active entries flow into his system prompt; retired
            ones stay in the table for history. Edits propagate to live
            chat within ~30 seconds.
          </p>
        </div>
      </div>

      <MaxLoreManager />
    </div>
  );
}
