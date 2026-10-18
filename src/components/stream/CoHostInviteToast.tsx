"use client";

// Listens on `cohost:user:{userId}` Supabase channel for incoming co-host
// invitations and displays an Accept/Decline toast in the bottom-right.
// Mounted globally inside AppShell so listeners anywhere in the app see the prompt.
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, Mic, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/Avatar";
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";

interface IncomingInvite {
  id: string;
  streamId: string;
  streamTitle: string;
  invitedBy: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

/**
 * Broadcast payloads are UNTRUSTED INPUT.
 *
 * `cohost:user:{userId}` is a Supabase channel and this toast is mounted
 * globally in AppShell, so it renders on every page for every signed-in
 * user. The channel key is a user id, which is served publicly by
 * /api/users/search — i.e. the topic is enumerable. Until the channel is
 * marked private AND `realtime.messages` RLS restricts who may emit
 * `invite`, anything that can reach the project can push a payload here,
 * and this component used to `setInvite(payload.payload as IncomingInvite)`
 * — a bare cast — then render the name, the stream title and an <img> from
 * whatever URL arrived, inside trusted app chrome.
 *
 * This validates the shape and drops anything malformed. It does NOT make
 * the channel authentic — that is the RLS work — but it removes the
 * arbitrary-markup and arbitrary-image-origin legs.
 */
/** Hosts real avatars are served from (mirrors next.config's remotePatterns
 *  for the avatar-bearing buckets). An https URL on any other host is either
 *  a next/image render crash or an attacker-chosen face — both refused. */
function isAllowedAvatarHost(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    return (
      u.hostname.endsWith(".amazonaws.com") ||
      u.hostname.endsWith(".supabase.co")
    );
  } catch {
    return false;
  }
}

function parseInvite(raw: unknown): IncomingInvite | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const by = r.invitedBy as Record<string, unknown> | undefined;
  const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  if (!str(r.id) || !str(r.streamId) || !by) return null;
  // Only `username` is required on the sender. `invitedBy.id` is deliberately
  // NOT required: nothing in this component reads it, so no existing payload
  // is proven to carry it — hard-requiring it would silently drop every real
  // invite and take the feature offline with nothing but a console.warn.
  if (!str(by.username)) return null;
  return {
    id: r.id,
    streamId: r.streamId,
    streamTitle: str(r.streamTitle) ? r.streamTitle.slice(0, 120) : "",
    invitedBy: {
      id: str(by.id) ? by.id : "",
      username: by.username.slice(0, 40),
      displayName: str(by.displayName) ? by.displayName.slice(0, 60) : null,
      // Host-allowlisted, not trusted wholesale. Avatar renders through
      // next/image, which THROWS "hostname not configured" during render for
      // an unallowlisted host — inside a toast mounted globally in AppShell,
      // that crash takes the app's chrome with it. Restricting to the hosts
      // real avatars are actually served from keeps the legitimate invite
      // looking right while denying an attacker an arbitrary face.
      avatarUrl: str(by.avatarUrl) && isAllowedAvatarHost(by.avatarUrl)
        ? by.avatarUrl
        : null,
    },
  };
}

export function CoHostInviteToast({ userId }: { userId: string }) {
  const [invite, setInvite] = useState<IncomingInvite | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();
  // The app-wide v2 room, when one is mounted. An invite almost always
  // arrives while the invitee is LISTENING in that room, so accepting must
  // keep them there: navigating to /streams/[id] mounted the legacy room
  // under the same LiveKit identity while the v2 session was still
  // connected, and LiveKit evicts one of two sessions with one identity.
  const liveRoom = useOptionalLiveRoom();

  /** Take the invitee to the space without leaving the v2 room behind. */
  function goToSpace(streamId: string) {
    // Already on that space's legacy page (a share or studio link): stay. That
    // room refetches its hosts on host_added itself, and opening the v2 room
    // over it would put a second session under the same LiveKit identity.
    if (pathname === `/streams/${streamId}`) return;
    if (liveRoom) {
      // Already in it: stay put — the room refetches its stage on the
      // server's host_added broadcast and switches them to a mic.
      if (liveRoom.roomId === streamId) {
        liveRoom.restore();
        return;
      }
      liveRoom.openRoom(streamId, {
        surface: liveRoom.dockSlotEl ? "dock" : "modal",
      });
      return;
    }
    router.push(`/streams/${streamId}`);
  }

  useEffect(() => {
    const channel = supabase
      .channel(`cohost:user:${userId}`)
      .on("broadcast", { event: "invite" }, (payload) => {
        const parsed = parseInvite(payload.payload);
        if (!parsed) {
          console.warn("[cohost] dropped a malformed invite broadcast");
          return;
        }
        setInvite(parsed);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, supabase]);

  async function respond(action: "accept" | "decline") {
    if (!invite || busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/streams/${invite.streamId}/cohost-invites/${invite.id}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action }),
        }
      );
      if (res.ok && action === "accept") {
        const j = await res.json().catch(() => null);
        // Only a session ALREADY connected to this space keeps its listener
        // grant when the live push misses. A room opened fresh below mints its
        // token after the host row committed, so its mic already works and
        // the warning would be false. Read before goToSpace changes anything.
        const wasInSpace =
          pathname === `/streams/${invite.streamId}` ||
          liveRoom?.roomId === invite.streamId;
        goToSpace(invite.streamId);
        const live = j?.live?.status;
        if (wasInSpace && (live === "failed" || live === "not_configured"))
          // Deferred one tick so the room's restore paints before the alert
          // blocks the thread.
          window.setTimeout(
            () =>
              window.alert(
                "You're on stage — close the space and reopen it to unlock your mic."
              ),
            0
          );
      }
    } finally {
      setBusy(false);
      setInvite(null);
    }
  }

  if (!invite) return null;

  return (
    // z-[130]: ABOVE every live-room surface (dock z-[85], modal backdrop
    // z-[118], modal z-[119], bubble z-[120] in LiveRoomController). At z-50
    // the invite rendered BEHIND the room it was inviting someone into, and a
    // click on it landed on the modal backdrop, which minimizes the room.
    // role="alertdialog": the DOCKED room minimizes on any pointerdown outside
    // itself unless the target sits inside a dialog-type role
    // (LiveRoomController's outside-tap listener), so without it every tap on
    // this toast — Decline included — minimized the room being joined.
    <div
      role="alertdialog"
      aria-label="Co-host invitation"
      className="fixed bottom-20 lg:bottom-6 right-4 z-[130] w-80 max-w-[90vw] bg-ink-800 border border-ink-400 rounded-2xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom">
      <div className="px-4 pt-4 pb-3 border-b border-ink-600">
        <div className="flex items-center gap-2">
          <Mic size={14} className="text-white" />
          <span className="text-[10px] uppercase font-bold tracking-wide text-ink-300">
            Co-host invitation
          </span>
          <button
            onClick={() => setInvite(null)}
            className="ml-auto text-ink-400 hover:text-white"
            aria-label="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
        <div className="flex items-center gap-3 mt-3">
          <Avatar
            src={invite.invitedBy.avatarUrl}
            alt={invite.invitedBy.username}
            size={36}
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-white truncate">
              {invite.invitedBy.displayName ?? invite.invitedBy.username}
            </div>
            <div className="text-xs text-ink-400">
              wants you on stage in
            </div>
            <Link
              href={`/streams/${invite.streamId}`}
              onClick={(e) => {
                // Same rule as Accept: open the space in the app's room
                // rather than navigating to the legacy page under it.
                if (!liveRoom) return;
                e.preventDefault();
                goToSpace(invite.streamId);
              }}
              className="text-xs text-white truncate hover:underline"
            >
              "{invite.streamTitle}"
            </Link>
          </div>
        </div>
      </div>
      <div className="px-4 py-3 flex gap-2">
        <button
          onClick={() => respond("decline")}
          disabled={busy}
          className="flex-1 h-9 rounded-full bg-ink-700 text-white border border-ink-600 hover:bg-ink-600 transition text-sm font-semibold"
        >
          Decline
        </button>
        <button
          onClick={() => respond("accept")}
          disabled={busy}
          className="flex-1 h-9 rounded-full bg-white text-black hover:bg-ink-200 transition text-sm font-semibold inline-flex items-center justify-center gap-1.5"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : null}
          Accept
        </button>
      </div>
    </div>
  );
}
