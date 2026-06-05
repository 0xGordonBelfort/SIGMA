"use client";

// Listens on `cohost:user:{userId}` Supabase channel for incoming co-host
// invitations and displays an Accept/Decline toast in the bottom-right.
// Mounted globally inside AppShell so listeners anywhere in the app see the prompt.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Mic, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/Avatar";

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

export function CoHostInviteToast({ userId }: { userId: string }) {
  const [invite, setInvite] = useState<IncomingInvite | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const supabase = createClient();

  useEffect(() => {
    const channel = supabase
      .channel(`cohost:user:${userId}`)
      .on("broadcast", { event: "invite" }, (payload) => {
        setInvite(payload.payload as IncomingInvite);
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
        router.push(`/streams/${invite.streamId}`);
      }
    } finally {
      setBusy(false);
      setInvite(null);
    }
  }

  if (!invite) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 w-80 max-w-[90vw] bg-ink-800 border border-ink-400 rounded-2xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom">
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
