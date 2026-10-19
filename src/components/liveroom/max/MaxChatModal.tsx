"use client";

// MaxChatModal — a frame-scoped chat with Max AI, opened by tapping the Max
// avatar in the speaker grid (works for the host AND the audience). Distinct
// from the Stage Chat drawer tab (host/co-host/speaker only): this modal lets
// ANYONE in the room chat with Max one-on-one.
//
// Every message — Max's replies AND the user's — carries a ⋮ menu on the right
// with Post · Quote Post · Send via DM · Pin · Overlay. Pin is gated: only
// hosts / co-hosts / speakers see it (listeners don't get the Pin option). The
// menu is anchored in panel coordinates + rendered at panel level so it is
// never clipped by the message scroller. Actions are preview no-ops.
//
// Scoped to the phone frame (absolute inset-0), matching the room's other
// overlays — not portalled to document.body like the shared MaxAIModal.

import { useEffect, useRef, useState, type CSSProperties } from "react";
// Canned replies are demo furniture — the ROOM decides (demo switch AND not a
// real space).
import { useRoomDemoFurniture } from "../roomDemo";
import {
  X,
  MoreVertical,
  Repeat2,
  Quote,
  Send,
  Pin,
  PictureInPicture2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { MaxOrb } from "@/components/max/MaxOrb";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import type { UserBadge } from "@/components/org/BadgeIcon";

type MaxMsg = { id: string; kind: "max" | "user"; body: string };

type MaxUser = {
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  badges?: UserBadge[];
};

const SEED: MaxMsg[] = [
  {
    id: "m0",
    kind: "max",
    body: "Hey — I'm Max, Sigma's co-pilot. Ask me anything about this room, the token, or what's moving. I can post recaps, drop overlays, or say things aloud to the room.",
  },
];

// Canned replies. These are MARKET-SHAPED ("momentum's up and buyers are
// stepping in", "the chart's holding its trend") and were served in real
// rooms as if Max had actually looked — fabricated analysis next to a live
// Buy control. Demo seam only; outside demo Max says it isn't connected here
// rather than inventing a read (see the reply selection below).
const MAX_REPLIES = [
  "On it — quick read: momentum's up and buyers are stepping in. Want me to pin that or drop it as an overlay?",
  "Good question. Short version: yes — and I can post a one-line recap to the timeline if that helps.",
  "Tracking it now. I'd keep an eye on the next liquidity move. Want me to say this aloud to the room?",
  "Here's the gist — the chart's holding its trend. I can DM you the details or clip the key moment.",
];

// The ⋮ trigger on each message. Reports its rect so the shared menu anchors
// next to it (never clipped by the scroller).
function MsgMenuBtn({
  active,
  onOpen,
}: {
  active: boolean;
  onOpen: (rect: DOMRect) => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())}
      aria-haspopup="menu"
      aria-expanded={active}
      aria-label="Message options"
      className={cn(
        "h-7 w-7 shrink-0 -mr-1 rounded-full inline-flex items-center justify-center transition",
        active
          ? "bg-ink-700 text-white"
          : "text-ink-400 hover:text-white hover:bg-ink-800"
      )}
    >
      <MoreVertical size={16} />
    </button>
  );
}

// The per-message action menu. Pin is included ONLY when the viewer may pin
// (host / co-host / speaker); listeners never see it.
function MaxMsgMenu({
  style,
  canPin,
  onClose,
}: {
  style: CSSProperties;
  canPin: boolean;
  onClose: () => void;
}) {
  const items: { icon: typeof Repeat2; label: string }[] = [
    { icon: Repeat2, label: "Post" },
    { icon: Quote, label: "Quote Post" },
    { icon: Send, label: "Send via DM" },
    ...(canPin ? [{ icon: Pin, label: "Pin" }] : []),
  ];
  return (
    <>
      <div className="absolute inset-0 z-40" onClick={onClose} aria-hidden />
      <div
        role="menu"
        className="absolute z-50 min-w-[184px] rounded-xl border border-white/15 shadow-2xl py-1"
        style={{ ...style, background: "#242429" }}
      >
        {items.map(({ icon: Icon, label }) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            onClick={onClose}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-ink-100 hover:bg-white/10 transition text-left"
          >
            <Icon size={15} className="text-ink-300 shrink-0" />
            {label}
          </button>
        ))}
        <div className="my-1 mx-2 h-px bg-white/10" aria-hidden />
        <button
          type="button"
          role="menuitem"
          onClick={onClose}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-green-300 hover:bg-green-500/10 transition text-left"
        >
          <PictureInPicture2 size={15} className="text-green-300 shrink-0" />
          Overlay
        </button>
      </div>
    </>
  );
}

export function MaxChatModal({
  open,
  onClose,
  currentUser,
  canPin,
}: {
  open: boolean;
  onClose: () => void;
  /** The signed-in viewer — author of the messages they send to Max. */
  currentUser: MaxUser;
  /** Whether the viewer may Pin (host / co-host / speaker). */
  canPin: boolean;
}) {
  const demo = useRoomDemoFurniture();
  const [messages, setMessages] = useState<MaxMsg[]>(SEED);
  const [draft, setDraft] = useState("");
  const [msgMenu, setMsgMenu] = useState<{
    id: string;
    style: CSSProperties;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const replyIdx = useRef(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length]);
  // Clear any open menu when the modal closes so it never reappears stale.
  useEffect(() => {
    if (!open) setMsgMenu(null);
  }, [open]);

  if (!open) return null;

  const openMsgMenuAt = (id: string, rect: DOMRect) => {
    const panel = panelRef.current;
    const menuH = canPin ? 250 : 212;
    let style: CSSProperties = { right: 8, top: 8 };
    if (panel) {
      const p = panel.getBoundingClientRect();
      // Effective render scale — the docked room is transform-scaled, so
      // gBCR deltas are in scaled px while this style applies in local px.
      const s = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
      const openUp = rect.bottom + menuH * s > p.bottom;
      style = {
        right: Math.max(6, (p.right - rect.right) / s),
        top: openUp
          ? Math.max(6, (rect.top - p.top) / s - menuH - 4)
          : (rect.bottom - p.top) / s + 4,
      };
    }
    setMsgMenu({ id, style });
  };

  const send = () => {
    const body = draft.trim();
    if (!body) return;
    const base = messages.length;
    setMessages((m) => [...m, { id: `u-${base}`, kind: "user", body }]);
    setDraft("");
    // Outside a demo room, do not invent a market read — and a REAL space
    // counts as outside even with the demo switch on. Say plainly that the
    // in-room assistant isn't wired to the Max backend yet.
    const reply = demo
      ? MAX_REPLIES[replyIdx.current % MAX_REPLIES.length]
      : "I'm not connected in this room yet — I can't answer about the token or the market here.";
    replyIdx.current += 1;
    // Max "thinks" for a beat, then replies.
    window.setTimeout(() => {
      setMessages((m) => [...m, { id: `m-${base}`, kind: "max", body: reply }]);
    }, 650);
  };

  return (
    // The overlay fills the frame ONLY to catch a tap-to-dismiss — it is fully
    // transparent, so the video area above the drawer stays visible and is
    // never covered or dimmed. The drawer itself occupies just the bottom half.
    <div
      className="absolute inset-0 z-[120] flex items-end justify-center"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Chat with Max AI"
        onClick={(e) => e.stopPropagation()}
        className="relative flex h-[52%] w-full flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-ink-900"
        style={{ boxShadow: "0 -18px 40px rgba(0, 0, 0, 0.55)" }}
      >
        {/* Header */}
        <div className="shrink-0 border-b border-white/10 px-4 pt-2 pb-3">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
          <div className="flex items-center gap-2.5">
            <span
              className="shrink-0 inline-flex items-center justify-center"
              style={{
                filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
              }}
            >
              <MaxOrb size={36} glow breathing />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <MaxIdentityName className="text-[15px] font-extrabold leading-tight" />
                <VerifiedCheck size={15} title="Sigma — verified Co-Pilot" />
                <span className="text-[11px] font-normal text-white/55">
                  @maxai
                </span>
              </div>
              <div className="text-[11px] text-ink-400 leading-tight mt-0.5">
                Sigma&apos;s co-pilot · anyone can chat
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto px-3 pt-3 pb-2 space-y-3"
        >
          {messages.map((m) =>
            m.kind === "max" ? (
              <div key={m.id} className="relative flex items-start gap-2 pr-1">
                <span
                  className="shrink-0 inline-flex items-center justify-center"
                  style={{
                    filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
                  }}
                >
                  <MaxOrb size={32} glow breathing />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
                    <MaxIdentityName className="text-[11px] font-extrabold leading-tight" />
                    <VerifiedCheck
                      size={16}
                      title="Sigma — verified Co-Pilot"
                    />
                    <span className="text-[11px] font-normal text-white/55 ml-1">
                      @maxai
                    </span>
                  </div>
                  <div className="text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
                    {m.body}
                  </div>
                </div>
                <MsgMenuBtn
                  active={msgMenu?.id === m.id}
                  onOpen={(rect) => openMsgMenuAt(m.id, rect)}
                />
              </div>
            ) : (
              <div key={m.id} className="relative flex items-start gap-2 pr-1">
                <Avatar
                  src={currentUser.avatarUrl ?? undefined}
                  alt={currentUser.displayName ?? currentUser.username}
                  size={32}
                  className="shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
                    <span className="truncate text-white font-extrabold">
                      {currentUser.displayName ?? currentUser.username}
                    </span>
                    <span className="text-[11px] font-normal text-white/55 truncate">
                      @{currentUser.username}
                    </span>
                  </div>
                  <div className="text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
                    {m.body}
                  </div>
                </div>
                <MsgMenuBtn
                  active={msgMenu?.id === m.id}
                  onOpen={(rect) => openMsgMenuAt(m.id, rect)}
                />
              </div>
            )
          )}
        </div>

        {/* Composer */}
        <div className="shrink-0 border-t border-white/5 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Message Max…"
              className="flex-1 h-10 rounded-full bg-ink-950 border border-ink-700 px-4 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/60 transition"
            />
            <button
              type="button"
              onClick={send}
              disabled={!draft.trim()}
              aria-label="Send"
              className="h-10 w-10 shrink-0 rounded-full inline-flex items-center justify-center bg-green-500 text-black transition hover:bg-green-400 active:scale-95 disabled:opacity-40 disabled:hover:bg-green-500"
            >
              <Send size={16} />
            </button>
          </div>
        </div>

        {msgMenu && (
          <MaxMsgMenu
            style={msgMenu.style}
            canPin={canPin}
            onClose={() => setMsgMenu(null)}
          />
        )}
      </div>
    </div>
  );
}
