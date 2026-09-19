"use client";

// Real-time chat backed by Supabase Realtime broadcasts on chat:{streamId}.
// Each message renders as a rounded gray bubble with the author row on
// top and the body below — matching the live-space mockup. The pinned
// Super Chats panel sits above the message list; the Super Chat composer
// is now triggered from a global floating button next to Post (see
// SuperChatFab).
//
// Author rendering routes through `<AuthorAvatar />`, which transparently
// substitutes Max AI's glowing orb (+ "Max AI" with green "AI" via
// `<MaxIdentityName />`) when `user.isSystemAI` is true. Human messages
// continue to render `@handle` text without an avatar — Max's chrome
// is the only place we add the avatar tile (intentional: keeps the
// chat lightweight + makes Max's reply visually stand out as the AI).
import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { SuperChatsPanel } from "./SuperChatsPanel";
import { AuthorAvatar } from "@/components/ui/AuthorAvatar";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { isMaxAI } from "@/lib/max/identity";

interface ChatMsg {
  id: string;
  body: string;
  createdAt: string;
  // Shape mirrors the chat route's user-select. `isSystemAI` +
  // `displayName` are surfaced so the row can branch into Max's
  // orb-and-styled-name rendering without an extra DB lookup.
  user: {
    id: string;
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    isSystemAI?: boolean | null;
  };
}

export function ChatPanel({
  streamId,
  currentUser,
  showHeader = false,
}: {
  streamId: string;
  currentUser: { id: string; username: string };
  /** When false, the parent is responsible for rendering its own chat header. */
  showHeader?: boolean;
}) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState("");
  // Separates "nobody has spoken yet" from "we never got the transcript".
  // The GET can legitimately 403 (private / token-gated / subscriber-only
  // rooms are gated by checkStreamAccess), and showing the invitational
  // empty state over that would tell the user the room is quiet when it
  // isn't.
  const [loadError, setLoadError] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const supabase = createClient();

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    fetch(`/api/streams/${streamId}/chat`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`chat history ${r.status}`);
        return (await r.json()) as { messages?: ChatMsg[] };
      })
      .then((d) => {
        if (!cancelled) setMessages(d.messages ?? []);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [streamId]);

  useEffect(() => {
    const channel = supabase
      .channel(`chat:${streamId}`)
      // ── THE BROADCAST IS A SIGNAL, NOT THE MESSAGE ──
      // `payload.payload as ChatMsg` was an unchecked cast off a default-public
      // channel: anyone with the bundled anon key could render a line under the
      // creator's handle — or as Max AI — in a room they were 403'd out of,
      // with nothing persisted so it never reached the moderator transcript.
      // The server now sends {messageId} only; the rows come from the gated GET.
      .on("broadcast", { event: "message" }, () => {
        void (async () => {
          try {
            const res = await fetch(`/api/streams/${streamId}/chat`);
            if (!res.ok) return;
            const d = await res.json();
            if (Array.isArray(d?.messages)) setMessages(d.messages);
          } catch {
            /* a failed refetch just means this tick shows nothing new */
          }
        })();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [streamId, supabase]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    setSendError(null);
    try {
      const res = await fetch(`/api/streams/${streamId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) throw new Error(`chat send ${res.status}`);
    } catch {
      // Rows only ever paint from the Supabase broadcast echo, so a
      // failed POST (401 expired session, 403 gate, offline) leaves
      // nothing on screen at all — the text would simply vanish. Put it
      // back in the composer so a retry is one tap away, unless the user
      // already started typing something else in the meantime.
      setDraft((d) => (d.trim() ? d : body));
      setSendError("Message not sent. Try again.");
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {showHeader && (
        <div className="px-4 h-11 flex items-center text-sm font-bold text-white border-b border-ink-600/60">
          Live chat
        </div>
      )}

      {/* Pinned Super Chats above the chat scroll */}
      <SuperChatsPanel streamId={streamId} />

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-2 space-y-2 min-h-0"
      >
        {messages.length === 0 && (
          <div className="text-ink-400 text-xs px-1 py-2">
            {loadError
              ? "Couldn't load chat history."
              : "Be the first to say something."}
          </div>
        )}
        {messages.map((m) => {
          const isMax = isMaxAI(m.user);
          return (
            <div
              key={m.id}
              className={
                // Subtle green tint on Max's bubbles so his replies
                // visually pop in a long human-chat scroll without
                // shouting. Human bubbles keep the existing ink
                // background unchanged.
                isMax
                  ? "rounded-2xl bg-green-400/5 border border-green-400/25 px-3 py-2"
                  : "rounded-2xl bg-ink-800/80 px-3 py-2"
              }
            >
              {/* Author row — orb + styled name for Max, @handle
                  text for humans (same layout as before for the
                  human path, no extra avatar tile). */}
              <div className="flex items-center gap-1.5 leading-tight">
                {isMax && (
                  <AuthorAvatar
                    user={m.user}
                    size={18}
                    glow
                  />
                )}
                {isMax ? (
                  <MaxIdentityName className="text-[11px] font-extrabold" />
                ) : (
                  <span className="text-[11px] text-ink-300 font-semibold">
                    @{m.user.username}
                  </span>
                )}
              </div>
              <div className="text-[13px] text-white break-words leading-snug mt-0.5">
                {m.body}
              </div>
            </div>
          );
        })}
      </div>

      {sendError && (
        <div
          role="status"
          className="px-3 pt-1.5 text-[11px] font-semibold text-rose-300"
        >
          {sendError}
        </div>
      )}

      <form
        onSubmit={send}
        className="p-2 flex items-center gap-2 border-t border-ink-600/60"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message"
          className="flex-1 h-9 rounded-full bg-ink-800 border border-ink-600 px-3 text-xs text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
        />
        <button
          type="submit"
          className="h-9 w-9 rounded-full bg-white text-black flex items-center justify-center hover:bg-ink-200 transition shrink-0"
          aria-label="Send"
        >
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
