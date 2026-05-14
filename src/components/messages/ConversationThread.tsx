"use client";

// Single DM thread — fetches messages, subscribes to Supabase Realtime
// for new messages, renders + composer.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Send, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";

interface Message {
  id: string;
  body: string;
  createdAt: string;
  sender: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

interface Other {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

interface Props {
  conversationId: string;
  currentUserId: string;
  initialOther: Other | null;
}

export function ConversationThread({
  conversationId,
  currentUserId,
  initialOther,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const supabase = createClient();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Initial fetch
  useEffect(() => {
    fetch(`/api/conversations/${conversationId}/messages`)
      .then((r) => r.json())
      .then((d) => {
        setMessages(d.messages ?? []);
        setLoading(false);
      });
  }, [conversationId]);

  // Realtime subscription
  useEffect(() => {
    const channel = supabase
      .channel(`dm:${conversationId}`)
      .on("broadcast", { event: "message" }, (payload) => {
        const m = payload.payload as Message;
        setMessages((prev) => {
          if (prev.some((x) => x.id === m.id)) return prev;
          return [...prev, m];
        });
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, supabase]);

  // Auto-scroll on new message
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setDraft("");
    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const data = await res.json();
      if (data.message) {
        setMessages((m) =>
          m.some((x) => x.id === data.message.id) ? m : [...m, data.message]
        );
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-col h-full">
      {/* Thread header */}
      <header className="flex items-center gap-3 px-3 h-14 border-b border-ink-600 sticky top-0 bg-black/90 backdrop-blur z-10">
        <Link
          href="/messages"
          className="lg:hidden h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </Link>
        {initialOther && (
          <Link
            href={`/profile/${initialOther.username}`}
            className="flex items-center gap-2 min-w-0 hover:underline"
          >
            <Avatar
              src={initialOther.avatarUrl}
              alt={initialOther.username}
              size={32}
            />
            <div className="min-w-0">
              <div className="font-bold text-sm truncate flex items-center gap-1">
                <span>
                  {initialOther.displayName ?? initialOther.username}
                </span>
                {initialOther.badges && initialOther.badges.length > 0 && (
                  <BadgeRow badges={initialOther.badges} size={12} />
                )}
              </div>
              <div className="text-xs text-ink-400 truncate">
                @{initialOther.username}
              </div>
            </div>
          </Link>
        )}
      </header>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
        {loading ? (
          <div className="flex justify-center pt-8">
            <Loader2 size={18} className="animate-spin text-ink-400" />
          </div>
        ) : messages.length === 0 ? (
          <div className="text-center text-ink-400 text-sm pt-8">
            No messages yet. Say hi.
          </div>
        ) : (
          messages.map((m) => {
            const fromMe = m.sender.id === currentUserId;
            return (
              <div
                key={m.id}
                className={cn(
                  "flex",
                  fromMe ? "justify-end" : "justify-start"
                )}
              >
                <div
                  className={cn(
                    "max-w-[75%] rounded-2xl px-4 py-2 text-[15px]",
                    fromMe
                      ? "bg-white text-black rounded-br-sm"
                      : "bg-ink-700 text-white rounded-bl-sm"
                  )}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={send}
        className="p-3 border-t border-ink-600 flex items-center gap-2 bg-black"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Send a message"
          maxLength={2000}
          className="flex-1 h-11 rounded-full bg-ink-800 border border-ink-600 px-4 text-sm text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
        />
        <button
          type="submit"
          disabled={!draft.trim() || sending}
          className="h-11 w-11 rounded-full bg-white text-black flex items-center justify-center hover:bg-ink-200 transition disabled:opacity-40"
          aria-label="Send"
        >
          {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
        </button>
      </form>
    </div>
  );
}
