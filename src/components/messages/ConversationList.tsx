"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { formatRelative, cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";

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
}: {
  activeId?: string;
}) {
  const [convos, setConvos] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/conversations")
      .then((r) => r.json())
      .then((d) => {
        setConvos(d.conversations ?? []);
        setLoading(false);
      });
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 size={18} className="animate-spin text-ink-400" />
      </div>
    );
  }

  if (convos.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-ink-400">
        <p className="font-semibold text-white mb-1">No messages yet</p>
        <p className="text-sm">
          Start a conversation from someone's profile or the{" "}
          <Link href="/search" className="underline text-white">
            search page
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div>
      {convos.map((c) => (
        <Link
          key={c.id}
          href={`/messages/${c.id}`}
          className={cn(
            "flex items-start gap-3 px-4 py-3 border-b border-ink-600 hover:bg-ink-800/50 transition",
            activeId === c.id && "bg-ink-800/70"
          )}
        >
          <Avatar
            src={c.other?.avatarUrl}
            alt={c.other?.username ?? "?"}
            size={44}
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline gap-2">
              <div className="font-bold truncate flex items-center gap-1">
                <span>
                  {c.other?.displayName ?? c.other?.username ?? "Unknown"}
                </span>
                {c.other?.badges && c.other.badges.length > 0 && (
                  <BadgeRow badges={c.other.badges} size={13} />
                )}
              </div>
              <div className="text-ink-400 text-sm truncate">
                @{c.other?.username}
              </div>
              <div className="ml-auto shrink-0 text-xs text-ink-400">
                {c.lastMessage && formatRelative(c.lastMessage.createdAt)}
              </div>
            </div>
            <div
              className={cn(
                "text-sm truncate mt-0.5",
                c.unread ? "text-white font-semibold" : "text-ink-400"
              )}
            >
              {c.lastMessage
                ? `${c.lastMessage.fromMe ? "You: " : ""}${c.lastMessage.body}`
                : "Say hi 👋"}
            </div>
          </div>
          {c.unread && (
            <span className="h-2 w-2 rounded-full bg-white shrink-0 mt-2" />
          )}
        </Link>
      ))}
    </div>
  );
}
