"use client";

import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatRelative, cn } from "@/lib/utils";
import { MessageCircle } from "lucide-react";
import { EmptyMark } from "@/components/ui/EmptyList";
import { convName, useConversations } from "./useConversations";

export function ConversationList({
  activeId,
  query,
}: {
  activeId?: string;
  query?: string;
}) {
  const { convos, visible, loading, loadError, retry, q, nextCursor, loadOlder, loadingMore } = useConversations({ activeId, query });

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

  // Distinguish "your inbox is empty" from "we couldn't load your inbox".
  if (loadError && convos.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="mb-1 font-bold text-white">Couldn&apos;t load messages</p>
        <p className="mb-4 text-sm text-ink-400">
          Something went wrong reaching your inbox.
        </p>
        <button
          type="button"
          onClick={retry}
          className="rounded-xl border border-ink-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/5"
        >
          Try again
        </button>
      </div>
    );
  }

  if (convos.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <EmptyMark className="mb-6 lg:hidden" />
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25 max-lg:hidden">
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
          {c.isGroup ? (
            <div className="relative h-[46px] w-[46px] shrink-0">
              <div className="absolute left-0 top-0">
                <Avatar src={c.others[0]?.avatarUrl} alt="" size={30} />
              </div>
              <div className="absolute bottom-0 right-0 rounded-full ring-2 ring-ink-950">
                <Avatar src={c.others[1]?.avatarUrl} alt="" size={30} />
              </div>
            </div>
          ) : (
            <Avatar
              src={c.others[0]?.avatarUrl}
              alt={c.others[0]?.username ?? "?"}
              size={46}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-bold text-[14.5px] text-white">
                {convName(c)}
              </span>
              {!c.isGroup && c.others[0]?.badges && c.others[0].badges.length > 0 && (
                <BadgeRow badges={c.others[0].badges} size={13} />
              )}
              <span className="truncate text-[13px] text-ink-500">
                {c.isGroup
                  ? `${c.others.length + 1} members`
                  : `@${c.others[0]?.username}`}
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
      {!q && nextCursor && (
        <div className="px-3 py-3">
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={loadingMore}
            className="w-full rounded-xl border border-ink-700 py-2 text-[13px] font-bold text-ink-300 transition hover:bg-white/5 hover:text-white disabled:opacity-60"
          >
            {loadingMore ? "Loading…" : "Load older conversations"}
          </button>
        </div>
      )}
    </div>
  );
}
