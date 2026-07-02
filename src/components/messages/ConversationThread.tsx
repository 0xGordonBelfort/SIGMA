"use client";

// Single DM thread — fetches messages, subscribes to Supabase Realtime
// for new messages, renders + composer.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Send, Loader2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";
import type { DMAttachment } from "@/lib/dmAttachment";
import { takePendingShare } from "@/lib/pendingShare";

interface Message {
  id: string;
  body: string;
  attachment?: DMAttachment | null;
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
  // A shared card staged from the Share sheet — pre-loaded in the composer,
  // ready to send (with an optional typed note).
  const [pendingCard, setPendingCard] = useState<DMAttachment | null>(null);
  const supabase = createClient();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Pick up a card handed off from the Share sheet (one-shot).
  useEffect(() => {
    const p = takePendingShare();
    if (p?.attachment) {
      setPendingCard(p.attachment);
      if (p.text) setDraft(p.text);
    }
  }, []);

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
    const attachment = pendingCard;
    if ((!body && !attachment) || sending) return;
    setSending(true);
    setDraft("");
    setPendingCard(null);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body,
          ...(attachment ? { attachment } : {}),
        }),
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
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-ink-800 bg-ink-900/85 px-3 backdrop-blur-md">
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
            const card =
              m.attachment && m.attachment.type === "pnl_card"
                ? m.attachment
                : null;
            const hasText = Boolean(m.body?.trim());
            // Render resilience: an older attachment-only DM whose attachment no
            // longer passes the tightened http(s)-only schema arrives here as
            // attachment:null with empty text. Rather than paint an empty
            // bubble, show a subtle muted placeholder so the message isn't
            // silently swallowed. (Truly empty messages can't be sent — the
            // composer guards against body+attachment both being blank.)
            if (!hasText && !card) {
              return (
                <div
                  key={m.id}
                  className={cn("flex", fromMe ? "justify-end" : "justify-start")}
                >
                  <div className="max-w-[75%] rounded-2xl bg-ink-800/60 px-3.5 py-2 text-[13px] italic leading-snug text-ink-500 ring-1 ring-inset ring-white/[0.04]">
                    Unsupported attachment
                  </div>
                </div>
              );
            }
            return (
              <div
                key={m.id}
                className={cn(
                  "flex",
                  fromMe ? "justify-end" : "justify-start"
                )}
              >
                {card ? (
                  <div
                    className={cn(
                      "flex max-w-[80%] flex-col gap-1",
                      fromMe ? "items-end" : "items-start"
                    )}
                  >
                    {m.body?.trim() && (
                      <div
                        className={cn(
                          "max-w-full rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm",
                          fromMe
                            ? "rounded-br-md bg-green-500 text-black"
                            : "rounded-bl-md bg-ink-800 text-white ring-1 ring-inset ring-white/[0.06]"
                        )}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      </div>
                    )}
                    <PnlCardBubble card={card} fromMe={fromMe} />
                  </div>
                ) : (
                  <div
                    className={cn(
                      "max-w-[75%] rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm",
                      fromMe
                        ? "rounded-br-md bg-green-500 text-black"
                        : "rounded-bl-md bg-ink-800 text-white ring-1 ring-inset ring-white/[0.06]"
                    )}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={send}
        className="flex flex-col gap-2 border-t border-ink-800 bg-ink-900 p-3"
      >
        {/* Staged PnL card (shared from the terminal) — ready to send. */}
        {pendingCard && (
          <ComposerCardChip
            card={pendingCard}
            onRemove={() => setPendingCard(null)}
          />
        )}
        <div className="flex items-center gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={pendingCard ? "Add a message (optional)" : "Start a new message"}
            maxLength={2000}
            className="h-11 flex-1 rounded-full border border-ink-700 bg-ink-800 px-4 text-[14px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
          />
          <button
            type="submit"
            disabled={(!draft.trim() && !pendingCard) || sending}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-green-500 text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
            aria-label="Send"
          >
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Compact preview of the staged PnL card sitting in the composer, with a
 *  remove button. */
function ComposerCardChip({
  card,
  onRemove,
}: {
  card: DMAttachment;
  onRemove: () => void;
}) {
  const isLiq = card.variant === "liquidity";
  const valueColor = card.up
    ? isLiq
      ? "text-sky-300"
      : "text-green-400"
    : "text-rose-400";
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-xl border bg-ink-800 px-2.5 py-2",
        isLiq ? "border-sky-400/30" : "border-green-400/30"
      )}
    >
      <Avatar
        src={card.avatarUrl ?? null}
        alt={card.username}
        size={36}
        className="!rounded-lg shrink-0"
      />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[11px] font-bold uppercase tracking-wide text-ink-400">
          {card.title}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className={cn("text-[14px] font-black tabular-nums", valueColor)}>
            {card.primary}
          </span>
          {card.secondary && (
            <span className={cn("text-[12px] font-bold", valueColor)}>
              {card.secondary}
            </span>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove card"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/10 hover:text-white"
      >
        <X size={15} />
      </button>
    </div>
  );
}

/** Rich PnL card bubble — a shared Token/Liquidity PnL rendered in-thread.
 *  Tapping it opens the linked Sigma page. */
function PnlCardBubble({
  card,
  fromMe,
}: {
  card: DMAttachment;
  fromMe: boolean;
}) {
  const isLiq = card.variant === "liquidity";
  const accent = isLiq ? "#38bdf8" : "#4ade80";
  const glow = isLiq ? "rgba(56,189,248,0.18)" : "rgba(74,222,128,0.18)";
  const valueColor = card.up
    ? isLiq
      ? "text-sky-300"
      : "text-green-400"
    : "text-rose-400";
  // Defense-in-depth: never hand a non-http(s) URL (javascript:, data:, …) to
  // the <a href>. The schema rejects these at write time now, but attachments
  // stored before the tightening still flow through here — degrade to a
  // non-clickable card instead of a live link (and never crash the thread).
  const safeUrl = /^https?:\/\//i.test(card.url) ? card.url : null;
  const frameClass = cn(
    "group block w-[80%] max-w-[300px] overflow-hidden rounded-2xl border bg-ink-950 transition",
    fromMe ? "rounded-br-sm" : "rounded-bl-sm",
    isLiq ? "border-sky-400/25" : "border-green-400/25",
    safeUrl && "hover:-translate-y-px",
    safeUrl && (isLiq ? "hover:border-sky-400/50" : "hover:border-green-400/50")
  );
  const body = (
    <div className="relative p-3.5">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(120% 95% at 82% 8%, ${glow}, transparent 60%)`,
        }}
      />
      <div className="relative">
        {/* Identity */}
        <div className="flex items-center gap-2">
          <Avatar
            src={card.avatarUrl ?? null}
            alt={card.username}
            size={30}
            className="!rounded-lg shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-extrabold text-white">
              {card.name}
            </div>
            <div className="truncate text-[11px] text-ink-400">
              @{card.username}
            </div>
          </div>
        </div>

        {/* Headline figures */}
        <div className="mt-3">
          <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
            {card.title}
          </div>
          <div
            className={cn(
              "text-[26px] font-black leading-none tabular-nums",
              valueColor
            )}
          >
            {card.primary}
          </div>
          {card.secondary && (
            <div className={cn("mt-1 text-[13px] font-extrabold", valueColor)}>
              {card.secondary}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <SigmaMark size={18} stroke={accent} glyphFill={accent} title="Sigma" />
            <span className="text-[12px] font-black" style={{ color: accent }}>
              Sigma
            </span>
          </div>
          {safeUrl && (
            <span className="text-[11px] font-bold text-ink-400 transition group-hover:text-white">
              View →
            </span>
          )}
        </div>
      </div>
    </div>
  );
  return safeUrl ? (
    <a
      href={safeUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={frameClass}
    >
      {body}
    </a>
  ) : (
    <div className={frameClass}>{body}</div>
  );
}
