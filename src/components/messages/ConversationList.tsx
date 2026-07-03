"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { formatRelative, cn } from "@/lib/utils";
import { MessageCircle } from "lucide-react";

interface Conversation {
  id: string;
  other: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  } | null;
  lastMessage: { body: string; createdAt: string; fromMe: boolean } | null;
  updatedAt: string;
  unread: boolean;
}

export function ConversationList({
  activeId,
  query,
}: {
  activeId?: string;
  query?: string;
}) {
  const [convos, setConvos] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewerId, setViewerId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetch("/api/conversations")
        .then((r) => r.json())
        .then((d) => {
          setConvos(d.conversations ?? []);
          if (d.viewerId) setViewerId(d.viewerId);
          setLoading(false);
        })
        .catch(() => setLoading(false)),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Realtime inbox: refresh when any of the viewer's threads gets a new
  // message. The send route broadcasts to inbox:{viewerId}, so the list
  // reorders + unread dots update live without a reload.
  useEffect(() => {
    if (!viewerId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`inbox:${viewerId}`)
      .on("broadcast", { event: "update" }, () => {
        void load();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [viewerId, load]);

  const q = query?.trim().toLowerCase() ?? "";
  const visible = q
    ? convos.filter(
        (c) =>
          (c.other?.displayName ?? "").toLowerCase().includes(q) ||
          (c.other?.username ?? "").toLowerCase().includes(q)
      )
    : convos;

  if (loading) {
    return (
      <div className="py-1">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <div className="h-[46px] w-[46px] shrink-0 rounded-full bg-ink-800 animate-pulse" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3.5 w-2/5 rounded-full bg-ink-800 animate-pulse" />
              <div className="h-3 w-4/5 rounded-full bg-ink-800 animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (q && visible.length === 0) {
    return (
      <div className="px-6 py-10 text-center text-[13px] text-ink-500">
        No conversations match “{query}”.
      </div>
    );
  }

  if (convos.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25">
          <MessageCircle size={22} />
        </div>
        <p className="mb-1 font-bold text-white">No messages yet</p>
        <p className="text-sm text-ink-400">
          Start a conversation from someone&apos;s profile or the{" "}
          <Link href="/search" className="text-green-300 underline-offset-2 hover:underline">
            search page
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="py-1">
      {visible.map((c) => (
        <Link
          key={c.id}
          href={`/messages/${c.id}`}
          className={cn(
            "relative flex items-center gap-3 px-3 py-2.5 transition-colors",
            activeId === c.id
              ? "bg-white/[0.06]"
              : c.unread
                ? "bg-green-500/[0.04] hover:bg-white/[0.04]"
                : "hover:bg-white/[0.04]"
          )}
        >
          {/* active accent bar */}
          {activeId === c.id && (
            <span className="absolute left-0 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-r-full bg-green-400" />
          )}
          <Avatar
            src={c.other?.avatarUrl}
            alt={c.other?.username ?? "?"}
            size={46}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-bold text-[14.5px] text-white">
                {c.other?.displayName ?? c.other?.username ?? "Unknown"}
              </span>
              {c.other?.badges && c.other.badges.length > 0 && (
                <BadgeRow badges={c.other.badges} size={13} />
              )}
              <span className="truncate text-[13px] text-ink-500">
                @{c.other?.username}
              </span>
              <span className="ml-auto shrink-0 pl-1 text-[12px] text-ink-500">
                {c.lastMessage && formatRelative(c.lastMessage.createdAt)}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-2">
              <span
                className={cn(
                  "truncate text-[13px]",
                  c.unread ? "font-semibold text-white" : "text-ink-400"
                )}
              >
                {c.lastMessage
                  ? `${c.lastMessage.fromMe ? "You: " : ""}${c.lastMessage.body}`
                  : "Say hi 👋"}
              </span>
              {c.unread && (
                <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.8)]" />
              )}
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
