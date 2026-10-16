"use client";

// Bag Work — the per-card three-dot share menu. Reuses the platform's real
// share primitives: ItemActionsMenu (portaled kebab dropdown), useShareDM (the
// DM share sheet), and the QuoteStreamModal composer pattern. Actions:
// Post · Quote Post · React · Send via DM · Share to Live Room.
//
// Lazy-mounted like LiveCardMenu: the grid renders a cheap trigger button, and
// only the first click arms the full menu machinery (keeps a big board light).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, PenSquare, Quote, PictureInPicture2, Send, Radio, X } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { Avatar } from "@/components/ui/Avatar";
import { currencyGlyph } from "@/lib/bagwork/format";
import type { BountyVM } from "@/lib/bagwork/types";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { makeReactionSource } from "@/lib/reaction-sources";

const TRIGGER_CLASS =
  "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white";

/* The board's public address, as it lands in feed posts, DMs and clipboards.
   Retargeted to the marketplace tab when Bag Work stopped having its own page
   (founder 2026-10-11). /bag-work still 307s here, so links already in the
   wild keep working — but newly minted ones should name the real address. */
function boardUrl() {
  const path = "/diamonds?tab=bagwork";
  return typeof window !== "undefined"
    ? `${window.location.origin}${path}`
    : path;
}
function shareLine(b: BountyVM) {
  return `💼 Bounty: ${b.title} — ${b.reward.compact} ${b.reward.symbol}`;
}

export function BountyShareMenu({ bounty }: { bounty: BountyVM }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button
        type="button"
        aria-label={`More options for ${bounty.title}`}
        title="More options"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setArmed(true);
        }}
        className={TRIGGER_CLASS}
      >
        <MoreVertical size={15} />
      </button>
    );
  }
  return <ActiveMenu bounty={bounty} />;
}

function ActiveMenu({ bounty }: { bounty: BountyVM }) {
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteOpen, setQuoteOpen] = useState(false);
  // Clip Studio in reaction mode over this bounty (state-held: the studio
  // keys its reset on this reference).
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Auto-open the menu on the click that armed us.
  useEffect(() => {
    wrapRef.current?.querySelector("button")?.click();
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  function flash(msg: string) {
    setNotice(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 2600);
  }

  async function postToFeed() {
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: `${shareLine(bounty)}\n${boardUrl()}` }),
      });
      flash(res.ok ? "Posted to your feed" : "Couldn't post. Try again.");
    } catch {
      flash("Couldn't post. Try again.");
    }
  }

  function sendDM() {
    shareViaDM({
      title: bounty.title,
      subtitle: `${currencyGlyph(bounty.reward.currency)} ${bounty.reward.compact} ${bounty.reward.symbol} · @${bounty.poster.username}`,
      avatarUrl: bounty.poster.avatarUrl ?? undefined,
      message: `Check out this bounty — ${bounty.title}\n${boardUrl()}`,
    });
  }

  async function pinToRoom() {
    // No pin-into-room-content endpoint exists yet; copy a paste-ready share
    // so it can be pinned/dropped into any Live Room. (Wire to the room
    // content-slot pin action when that endpoint lands.)
    try {
      await navigator.clipboard.writeText(`${shareLine(bounty)}\n${boardUrl()}`);
      flash("Bounty copied — pin it in your Live Room");
    } catch {
      flash("Couldn't copy the link.");
    }
  }

  function openReact() {
    setReactSource(
      makeReactionSource({
        id: bounty.id,
        title: bounty.title,
        thumbnailUrl: bounty.graphicUrl,
        postText: shareLine(bounty),
        author: {
          username: bounty.poster.username,
          displayName: bounty.poster.displayName,
          avatarUrl: bounty.poster.avatarUrl,
        },
      })
    );
  }

  const actions = [
    { label: "Post", icon: PenSquare, onClick: postToFeed },
    { label: "Quote Post", icon: Quote, onClick: () => setQuoteOpen(true) },
    { label: "React", icon: PictureInPicture2, onClick: openReact },
    { label: "Send via DM", icon: Send, onClick: sendDM },
    { label: "Pin to Live Room", icon: Radio, onClick: pinToRoom },
  ];

  return (
    <>
      <span ref={wrapRef} className="contents">
        <ItemActionsMenu label={bounty.title} actions={actions} dense />
      </span>
      {quoteOpen ? <BountyQuoteModal bounty={bounty} onClose={() => setQuoteOpen(false)} onDone={() => flash("Quote posted")} /> : null}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
      {dmModal}
      {notice
        ? createPortal(
            <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[320] flex justify-center px-4" role="status">
              <div className="rounded-full border border-ink-700 bg-ink-800 px-4 py-2 text-sm font-semibold text-white shadow-2xl">
                {notice}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}

// Quote composer — copy of the QuoteStreamModal pattern, posting to /api/posts.
function BountyQuoteModal({
  bounty,
  onClose,
  onDone,
}: {
  bounty: BountyVM;
  onClose: () => void;
  onDone: () => void;
}) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit() {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      // /api/posts caps body at 500 chars — budget the comment around the
      // appended share line + URL so the combined post can never overflow.
      const tail = `${shareLine(bounty)}\n${boardUrl()}`;
      const comment = body.trim().slice(0, Math.max(0, 500 - tail.length - 2));
      const text = `${comment ? `${comment}\n\n` : ""}${tail}`;
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      if (!res.ok) throw new Error("post failed");
      onDone();
      onClose();
    } catch {
      setError("Couldn't post that. Please try again.");
      setSending(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-start justify-center bg-black/70 p-4 pt-[10vh] backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quote this bounty"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
          <h2 className="text-sm font-bold text-white">Quote this bounty</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
            <X size={16} />
          </button>
        </div>
        <div className="p-4">
          <textarea
            autoFocus
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={320}
            rows={3}
            placeholder="Add a comment…"
            className="w-full resize-none rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white/25 focus:outline-none"
          />
          {/* Embedded bounty preview */}
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/60 p-3">
            <Avatar src={bounty.poster.avatarUrl} alt={bounty.poster.username} size={36} className="shrink-0 ring-1 ring-ink-700" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-bold text-white">{bounty.title}</div>
              <div className="truncate text-[11px] text-ink-400">
                {currencyGlyph(bounty.reward.currency)} {bounty.reward.compact} {bounty.reward.symbol} · @{bounty.poster.username}
              </div>
            </div>
          </div>
          {error ? <p className="mt-2 text-xs font-medium text-rose-300">{error}</p> : null}
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={submit}
              disabled={sending}
              className="inline-flex items-center gap-2 rounded-2xl bg-green-500 px-5 py-2 text-sm font-bold text-black transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-60"
            >
              {sending ? "Posting…" : "Post"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
