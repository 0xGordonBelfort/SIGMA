// ─────────────────────────────────────────────────────────────────────
//  /inbox-preview — dev-only view of the DM + bell surfaces
// ─────────────────────────────────────────────────────────────────────
//
// /messages and /notifications are both behind the (app) auth wall, so the
// DEMO_MODE fixtures that populate them (src/lib/demoMessages.ts,
// src/lib/demoNotifications.ts) could not be seen rendering without signing
// in. This route mounts the REAL components — the real MessagesSidebar, the
// real ConversationList, the real ConversationThread and the real
// NotificationRow — against those same fixtures, so what is checked here is
// what the gated pages draw.
//
// Hard-404s outside `next dev`, exactly like /preview. It reads NO database
// and creates nothing.
//
// Outside the (app) layout there is no viewer switch, so the fixtures follow
// the DEMO_MODE build flag here — the same fallback useDemoMode() gives the
// components mounted below.

import { notFound } from "next/navigation";
import { MessagesSidebar } from "@/components/messages/MessagesSidebar";
import { ConversationThread } from "@/components/messages/ConversationThread";
import { NotificationRow } from "@/components/notifications/NotificationRow";
import { DEMO_MODE } from "@/lib/demoMode";
import {
  demoConversationById,
  demoConversations,
  demoUnreadConversationCount,
} from "@/lib/demoMessages";
import {
  demoNotifications,
  demoUnreadNotificationCount,
} from "@/lib/demoNotifications";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sigma — Inbox preview" };

/** Stands in for the signed-in user. Fixture messages sent "by me" carry
 *  this id, and it is the recipientId the SUBSCRIPTION_RENEWAL_DUE branch
 *  compares each actor against. */
const PREVIEW_VIEWER = {
  id: "preview-viewer",
  username: "blockchainrebels",
  displayName: "Max",
  avatarUrl: null,
};

export default async function InboxPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ thread?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();

  const sp = await searchParams;
  const convos = demoConversations(DEMO_MODE);
  const openId = sp?.thread ?? convos[0]?.id ?? "";
  const open = openId ? demoConversationById(openId, DEMO_MODE) : null;
  const notes = demoNotifications(PREVIEW_VIEWER, DEMO_MODE);

  return (
    <div className="min-h-screen bg-ink-900 text-white">
      <div className="border-b border-ink-800 px-6 py-3 text-[12px] font-bold uppercase tracking-[0.18em] text-ink-400">
        Inbox preview · dev only ·{" "}
        <span className="text-green-300">
          {demoUnreadConversationCount(DEMO_MODE)} unread DMs
        </span>{" "}
        ·{" "}
        <span className="text-green-300">
          {demoUnreadNotificationCount(DEMO_MODE)} unread notifications
        </span>
      </div>

      {/* ── Messages: the real 3-column shell (list + thread) ── */}
      <div className="flex h-[820px] overflow-hidden border-b border-ink-800">
        <aside className="flex w-[400px] shrink-0 flex-col border-r border-ink-800">
          <MessagesSidebar />
        </aside>
        <section className="min-w-0 flex-1">
          {open ? (
            <ConversationThread
              conversationId={open.id}
              currentUserId={PREVIEW_VIEWER.id}
              initialOther={open.isGroup ? null : open.others[0] ?? null}
              isGroup={open.isGroup}
              title={open.title}
              others={open.others}
            />
          ) : (
            <div className="grid h-full place-items-center text-ink-500">
              no fixture threads (demo mode off)
            </div>
          )}
        </section>
      </div>

      {/* ── Notifications: the real row renderer ── */}
      <div className="mx-auto max-w-[680px] px-4 py-8">
        <h2 className="mb-3 text-[11px] font-bold uppercase tracking-[0.18em] text-ink-500">
          Notifications ({notes.length} rows)
        </h2>
        <div className="overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-800">
          <div className="divide-y divide-ink-700/60">
            {notes.map((n) => (
              <NotificationRow key={n.id} n={n} viewerId={PREVIEW_VIEWER.id} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
