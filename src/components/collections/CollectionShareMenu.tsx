"use client";

// Collections — the per-card three-dot share menu. Same shape as
// BountyShareMenu: reuses the platform's real share primitives
// (ItemActionsMenu portaled kebab, useShareDM sheet, quote composer,
// ReactStudioLauncher) with the standard five actions:
// Post · Quote Post · React · Send via DM · Pin to Live Room.
// Lazy-armed so a big board stays light.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, PenSquare, Quote, PictureInPicture2, Send, Pin, MonitorPlay, X } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { CollectionVM } from "@/lib/collections/types";
import { readSolUsdSync } from "@/lib/launchpad/useSolUsd";

const TRIGGER_CLASS =
  "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white";

function boardUrl() {
  return typeof window !== "undefined" ? `${window.location.origin}/diamonds` : "/diamonds";
}
/** USD-first mint label (share strings are built at click time — the
 *  sync oracle read is warm by then; "—" withheld when it isn't). */
function mintLabel(c: CollectionVM): string {
  if (c.currency !== "SOL")
    return `◆ ${Math.round(c.mintPrice).toLocaleString("en-US")}`;
  const rate = readSolUsdSync();
  // A USD-priced collection needs no rate — mintPriceUsd IS dollars. Checked
  // first because such a row stores 0 in the legacy lamports column, so the
  // native path below would render "$0.00" for a drop that costs $25.
  if (c.mintPriceUsd != null) return `$${c.mintPriceUsd.toFixed(2)}`;
  return rate != null ? `$${(c.mintPrice * rate).toFixed(2)}` : "—";
}
function shareLine(c: CollectionVM) {
  return `🖼️ Collection: ${c.name} — mint ${mintLabel(c)} · ${c.minted}/${c.supply} minted`;
}

export function CollectionShareMenu({ collection }: { collection: CollectionVM }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button
        type="button"
        aria-label={`More options for ${collection.name}`}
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
  return <ActiveMenu collection={collection} />;
}

function ActiveMenu({ collection: c }: { collection: CollectionVM }) {
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteOpen, setQuoteOpen] = useState(false);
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
        body: JSON.stringify({ body: `${shareLine(c)}\n${boardUrl()}` }),
      });
      flash(res.ok ? "Posted to your feed" : "Couldn't post. Try again.");
    } catch {
      flash("Couldn't post. Try again.");
    }
  }

  function sendDM() {
    shareViaDM({
      title: c.name,
      subtitle: `${mintLabel(c)} mint · ${c.minted}/${c.supply} minted · @${c.creator.username}`,
      avatarUrl: c.creator.avatarUrl ?? undefined,
      message: `Check out this collection — ${c.name}\n${boardUrl()}`,
    });
  }

  async function pin() {
    // Same stand-in as BountyShareMenu: copy a paste-ready share until the
    // room content-slot pin endpoint lands.
    try {
      await navigator.clipboard.writeText(`${shareLine(c)}\n${boardUrl()}`);
      flash("Collection copied — pin it anywhere");
    } catch {
      flash("Couldn't copy the link.");
    }
  }

  function videoOverlay() {
    // The overlay pipeline isn't wired from this menu yet. Reporting
    // "Overlay queued for your Live Room" claimed a broadcast action had been
    // scheduled when nothing happened at all — the user would go looking for
    // it in their room. Say what is true instead.
    flash("Video Overlay isn't available from here yet");
  }

  function openReact() {
    setReactSource(
      makeReactionSource({
        id: c.id,
        title: c.name,
        thumbnailUrl: c.bannerUrl ?? c.avatarUrl,
        postText: shareLine(c),
        author: {
          username: c.creator.username,
          displayName: c.creator.displayName ?? c.creator.username,
          avatarUrl: c.creator.avatarUrl,
        },
      })
    );
  }

  // The standard six, in this exact order.
  const actions = [
    { label: "Post", icon: PenSquare, onClick: postToFeed },
    { label: "Quote Post", icon: Quote, onClick: () => setQuoteOpen(true) },
    { label: "Send via DM", icon: Send, onClick: sendDM },
    { label: "React", icon: PictureInPicture2, onClick: openReact },
    { label: "Pin", icon: Pin, onClick: pin },
    { label: "Video Overlay", icon: MonitorPlay, onClick: videoOverlay },
  ];

  return (
    <>
      <span ref={wrapRef} className="contents">
        <ItemActionsMenu label={c.name} actions={actions} dense />
      </span>
      {quoteOpen ? (
        <CollectionQuoteModal collection={c} onClose={() => setQuoteOpen(false)} onDone={() => flash("Quote posted")} />
      ) : null}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
      {dmModal}
      {notice
        ? createPortal(
            // bottom-6 puts the pill under the ~68px BottomMobileNav below lg.
            <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[320] flex justify-center px-4 max-lg:bottom-[calc(5rem_+_env(safe-area-inset-bottom))]" role="status">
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

// Quote composer — the BountyQuoteModal pattern with a collection preview.
function CollectionQuoteModal({
  collection: c,
  onClose,
  onDone,
}: {
  collection: CollectionVM;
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
      // /api/posts caps body at 500 chars — budget around the share tail.
      const tail = `${shareLine(c)}\n${boardUrl()}`;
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
      aria-label="Quote this collection"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
          <h2 className="text-sm font-bold text-white">Quote this collection</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
          >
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
          {/* Embedded collection preview */}
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/60 p-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-ink-700 text-[15px]">
              {c.avatarUrl ? <img src={c.avatarUrl} alt="" className="h-full w-full object-cover" /> : c.glyph}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-bold text-white">{c.name}</div>
              <div className="truncate text-[11px] text-ink-400">
                {mintLabel(c)} mint · {c.minted}/{c.supply} minted · @{c.creator.username}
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
