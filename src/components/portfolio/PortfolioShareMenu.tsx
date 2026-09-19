"use client";

// PortfolioShareMenu — the ⋯ share control on the Portfolio net-worth hero.
// Lets a user push their portfolio stats to the For You feed (Post / Quote) or
// to a friend (Send via DM), matching the app-wide three-dot share grammar
// (ink-800 dropdown, portaled above the hero, house SHARE_MENU_ITEMS order).
//
// FUNCTIONAL TODAY (frontend): "Post to timeline" + "Quote post" open a compose
// modal that renders a portfolio snapshot card and posts a real text update via
// POST /api/posts; "Send via DM" routes through the existing useShareDM flow
// (real recipient search + conversations API).
//
// BACKEND FOLLOW-UP (flagged, not built here): a rich "portfolio card" post/DM
// attachment type — so the snapshot renders as a visual card in the feed/thread
// like the PnL card does — needs a new attachment kind + shaper + renderer. The
// share text lands the stats today; the card is the enhancement.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  MoreVertical,
  PenSquare,
  PictureInPicture2,
  Quote,
  Send,
  Loader2,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsd2, formatPct } from "@/lib/portfolio/format";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";

export interface PortfolioShareSummary {
  netWorthUsd: number;
  /** Null when no real 24h change feed exists (the live-data path) —
   *  the pct is then omitted rather than sharing a fabricated figure. */
  change24hPct: number | null;
  /** Allocation segments for the mini bar: label, percent, "r,g,b" accent. */
  segments: { label: string; pct: number; rgb: string }[];
  /** True when the underlying figures are still demo/preview data. */
  isDemo: boolean;
}

type ShareMode = "post" | "quote";

const MENU_W = 172;

/** The one-line stats summary seeded into the composer + DM message. */
function summaryText(s: PortfolioShareSummary): string {
  const alloc = s.segments
    .filter((x) => x.pct >= 1)
    .map((x) => `${Math.round(x.pct)}% ${x.label}`)
    .join(" · ");
  const change =
    s.change24hPct != null ? ` (${formatPct(s.change24hPct)} 24h)` : "";
  return `My Sigma portfolio: ${formatUsd2(s.netWorthUsd)} net worth${change}${alloc ? ` — ${alloc}` : ""}. 💎`;
}

export function PortfolioShareMenu({ summary }: { summary: PortfolioShareSummary }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<ShareMode | null>(null);
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { shareViaDM, dmModal } = useShareDM();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const toggle = () => {
    if (open) return setOpen(false);
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      setPos({
        top: r.bottom + 6,
        left: Math.min(Math.max(8, r.right - MENU_W), window.innerWidth - MENU_W - 8),
      });
    }
    setOpen(true);
  };

  const items: { label: string; icon: LucideIcon; onClick: () => void }[] = [
    { label: "Post to timeline", icon: PenSquare, onClick: () => setMode("post") },
    { label: "Quote post", icon: Quote, onClick: () => setMode("quote") },
    {
      label: "React",
      icon: PictureInPicture2,
      onClick: () =>
        setReactSource(
          makeReactionSource({
            id: "portfolio-snapshot",
            title: "My Sigma portfolio",
            postText: summaryText(summary),
            author: { username: "you" },
          })
        ),
    },
    {
      label: "Send via DM",
      icon: Send,
      onClick: () =>
        shareViaDM({
          title: "My portfolio",
          subtitle: `${formatUsd2(summary.netWorthUsd)} net worth`,
          emoji: "💎",
          message: summaryText(summary),
        }),
    },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Share portfolio"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className="grid h-9 w-9 place-items-center rounded-2xl bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/5 transition-colors hover:bg-ink-700 hover:text-white"
      >
        <MoreVertical size={16} />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: "fixed", top: pos.top, left: pos.left, width: MENU_W }}
            className="z-[300] overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 py-1 shadow-2xl"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  it.onClick();
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-semibold text-ink-200 transition-colors hover:bg-ink-700 hover:text-white"
              >
                <it.icon size={15} className="shrink-0 text-ink-400" />
                {it.label}
              </button>
            ))}
          </div>,
          document.body
        )}

      {mode && (
        <PortfolioShareComposer
          mode={mode}
          summary={summary}
          onClose={() => setMode(null)}
        />
      )}
      {dmModal}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
    </div>
  );
}

/** Compose modal for the Post / Quote paths — renders the shareable snapshot
 *  card and posts a real update to the feed via POST /api/posts. */
function PortfolioShareComposer({
  mode,
  summary,
  onClose,
}: {
  mode: ShareMode;
  summary: PortfolioShareSummary;
  onClose: () => void;
}) {
  const router = useRouter();
  const [body, setBody] = useState(mode === "quote" ? "" : summaryText(summary));
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const up = (summary.change24hPct ?? 0) >= 0;

  async function submit() {
    if (posting) return;
    setPosting(true);
    setError(null);
    // In quote mode the snapshot line rides along after the user's take so the
    // stats always land in the post even when the rich card attachment isn't
    // wired yet.
    const text =
      mode === "quote"
        ? `${body.trim()}${body.trim() ? "\n\n" : ""}${summaryText(summary)}`.slice(0, 500)
        : (body.trim() || summaryText(summary)).slice(0, 500);
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      if (!res.ok) throw new Error();
      onClose();
      router.push("/feed");
    } catch {
      setError("Couldn't share right now — try again.");
      setPosting(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[320] flex items-start justify-center overflow-y-auto bg-black/70 p-4 pt-[10vh]"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-ink-700 px-4 py-3">
          <span className="text-[15px] font-bold text-white">
            {mode === "quote" ? "Quote your portfolio" : "Share to timeline"}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-7 w-7 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4">
          <textarea
            autoFocus
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder={
              mode === "quote" ? "Add your take…" : "Say something about your portfolio…"
            }
            className="w-full resize-none rounded-xl border border-ink-600 bg-ink-900 px-3.5 py-3 text-[14px] text-white placeholder:text-ink-500 focus:border-white focus:outline-none"
          />

          {/* Shareable snapshot card — the artifact users are posting. In quote
              mode it reads as an embedded quoted block. */}
          <div
            className={cn(
              "mt-3 overflow-hidden rounded-xl border bg-ink-900 p-3.5",
              mode === "quote" ? "border-ink-600" : "border-white/[0.08]"
            )}
          >
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-ink-500">
                Net worth
              </span>
              {summary.isDemo && (
                <span className="rounded-full border border-ink-700 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ink-500">
                  Preview
                </span>
              )}
            </div>
            <div className="mt-1 flex items-baseline gap-2.5">
              <span className="text-[26px] font-extrabold leading-none tabular-nums text-white">
                {formatUsd2(summary.netWorthUsd)}
              </span>
              {summary.change24hPct != null && (
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    up ? "bg-green-400/14 text-green-400" : "bg-rose-400/14 text-rose-400"
                  )}
                >
                  {formatPct(summary.change24hPct)} · 24h
                </span>
              )}
            </div>
            <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-ink-950">
              {summary.segments.map((s) => (
                <div key={s.label} style={{ width: `${s.pct}%`, background: `rgb(${s.rgb})` }} />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-400">
              {summary.segments
                .filter((s) => s.pct >= 1)
                .map((s) => (
                  <span key={s.label} className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: `rgb(${s.rgb})` }} />
                    {s.label} {Math.round(s.pct)}%
                  </span>
                ))}
            </div>
          </div>

          {error && <p className="mt-2 text-[12px] font-semibold text-rose-400">{error}</p>}

          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-[13px] font-bold text-ink-300 transition-colors hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={posting}
              className="inline-flex items-center gap-2 rounded-xl bg-green-400 px-5 py-2 text-[13px] font-bold text-black transition hover:bg-green-300 active:scale-[0.98] disabled:opacity-60"
            >
              {posting ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <PenSquare size={15} />
              )}
              {mode === "quote" ? "Quote" : "Post"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
