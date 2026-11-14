"use client";

// A small three-dot actions menu, visually matching the app's ItemActionsMenu (ink-800
// dropdown, ink-600 border). Shared across the Vault's Recent Reveals (Post / Repost /
// Send via DM), the floor chart, and the Marketplace listing cards (Post / Quote Post /
// Send via DM). The dropdown is PORTALED to body at z-[300] so it sits above any hover-card
// popover (an in-flow dropdown would be trapped under it by the row's stacking context),
// and the trigger stopPropagation()s so it doesn't fire a parent row's click / card link.
// Items ride the SAME share primitives as the sibling Collections cards
// (CollectionShareMenu): "Post" really posts the subject's share line via POST
// /api/posts, "Quote Post" opens a quote composer, "Send via DM" opens the real DM
// share sheet (useShareDM), and "React" fires the consumer's onReact (Clip Studio in
// reaction mode). Items with no backend yet (e.g. "Repost" — a Vault reveal has no
// Post row to repost) show the house "coming soon" notice instead of silently closing.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, PenSquare, PictureInPicture2, Quote, Send, X, type LucideIcon } from "lucide-react";
import { useShareDM } from "@/components/launchpad/useShareDM";

export type DiamondMenuItem = { label: string; icon: LucideIcon };

/** What the menu shares — the subject behind the row/card the ⋮ sits on. */
export interface DiamondShareSubject {
  /** Short preview title for the DM sheet / quote card, e.g. "Gold Diamond #0042". */
  title: string;
  /** Secondary preview line, e.g. "4.2 SOL ask · @nova". */
  subtitle?: string;
  /** Preview avatar (seller pfp / NFT art). */
  avatarUrl?: string | null;
  /** Emoji fallback when there's no avatar (useShareDM grammar). */
  emoji?: string;
  /** The one-line share text seeded into posts + DMs. */
  message: string;
  /** App path the share links to (defaults to the /diamonds board). */
  path?: string;
}

// Recent Reveals variant. No "Repost": a reveal isn't a Post row, so there is nothing
// to repost — the item was a permanent "coming soon" on every row.
export const REVEAL_MENU_ITEMS: DiamondMenuItem[] = [
  { label: "Post", icon: PenSquare },
  { label: "Send via DM", icon: Send },
];

// Share variant — the floor chart + the Marketplace listing cards.
export const SHARE_MENU_ITEMS: DiamondMenuItem[] = [
  { label: "Post", icon: PenSquare },
  { label: "Quote Post", icon: Quote },
  { label: "React", icon: PictureInPicture2 },
  { label: "Send via DM", icon: Send },
];

const MENU_W = 160;

/** Absolute share link — the CollectionShareMenu boardUrl pattern, with a path. */
export function diamondShareUrl(path = "/diamonds") {
  return typeof window !== "undefined" ? `${window.location.origin}${path}` : path;
}

export function DiamondActionsMenu({
  items = REVEAL_MENU_ITEMS,
  share,
  onReact,
}: {
  items?: DiamondMenuItem[];
  /** The subject Post / Quote Post / Send via DM act on. Without it those
   *  items fall back to the "coming soon" notice (never a silent close). */
  share?: DiamondShareSubject;
  /** Fired by the "React" item (SHARE variant) — opens the Clip Studio in
   *  reaction mode over the consumer's subject. */
  onReact?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { shareViaDM, dmModal } = useShareDM();

  // Post-open vertical clamp (the ItemActionsMenu pattern): `top` was only
  // ever `trigger.bottom + 4`, so a kebab low on a short viewport (a phone at
  // 812px) opened the fixed menu below the fold with no way to scroll to it.
  // Flip it above the trigger when it would spill.
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const r = ref.current?.getBoundingClientRect();
    if (!menu || !r) return;
    const menuH = menu.offsetHeight;
    let top = r.bottom + 4;
    if (top + menuH > window.innerHeight - 8) top = Math.max(8, r.top - menuH - 4);
    setPos((p) => (p && p.top === top ? p : p ? { ...p, top } : p));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    // The dropdown is portaled at position:fixed from a rect measured ONCE in
    // toggle(), and nothing ever re-measured it — a scroll left the menu
    // frozen in the viewport while its card scrolled away, so a Post / Quote /
    // DM menu ended up hovering over a different listing than the one it
    // actually shares. Close on scroll + resize (the ItemActionsMenu shape).
    // Scrolls inside the dropdown, and scrolls from containers that cannot
    // move the trigger (the Vault's auto-scrolling scan log, marquee rails),
    // are ignored — otherwise an unrelated scroller kills the open menu.
    const onScroll = (e: Event) => {
      const t = e.target;
      if (menuRef.current && t instanceof Node && menuRef.current.contains(t)) return;
      if (ref.current && t instanceof Node && !t.contains(ref.current)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  // Bottom-center status pill — the CollectionShareMenu flash grammar.
  function flash(msg: string) {
    setNotice(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 2600);
  }

  async function postToFeed(s: DiamondShareSubject) {
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: `${s.message}\n${diamondShareUrl(s.path)}` }),
      });
      flash(res.ok ? "Posted to your feed" : "Couldn't post. Try again.");
    } catch {
      flash("Couldn't post. Try again.");
    }
  }

  function sendDM(s: DiamondShareSubject) {
    shareViaDM({
      title: s.title,
      subtitle: s.subtitle,
      avatarUrl: s.avatarUrl ?? undefined,
      emoji: s.emoji,
      message: `${s.message}\n${diamondShareUrl(s.path)}`,
    });
  }

  function onItem(label: string) {
    if (label === "React") {
      if (onReact) onReact();
      else flash("React — coming soon");
      return;
    }
    if (share) {
      if (label === "Post") return void postToFeed(share);
      if (label === "Quote Post") return setQuoteOpen(true);
      if (label === "Send via DM") return sendDM(share);
    }
    // An item with no handler on this surface — the house "coming soon" notice,
    // never a silent close.
    flash(`${label} — coming soon`);
  }

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      setPos({
        top: r.bottom + 4,
        left: Math.min(Math.max(8, r.right - MENU_W), window.innerWidth - MENU_W - 8),
      });
    }
    setOpen(true);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          // don't let the click bubble to a parent click target (Recent Reveals row / card link)
          e.stopPropagation();
          toggle();
        }}
        className="grid h-7 w-7 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
      >
        <MoreVertical size={15} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: "fixed", top: pos.top, left: pos.left, width: MENU_W }}
            className="z-[300] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-2xl"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onItem(it.label);
                }}
                className="inline-flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-white transition hover:bg-ink-700"
              >
                <it.icon size={14} />
                {it.label}
              </button>
            ))}
          </div>,
          document.body
        )}
      {quoteOpen && share ? (
        <DiamondShareQuoteModal
          subject={share}
          onClose={() => setQuoteOpen(false)}
          onDone={() => flash("Quote posted")}
        />
      ) : null}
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
    </div>
  );
}

// Quote composer over a diamond share subject — the CollectionQuoteModal pattern
// (same portal / backdrop / card / preview-row / budget-around-the-tail grammar),
// generic over DiamondShareSubject so the Vault result modal reuses it too.
export function DiamondShareQuoteModal({
  subject,
  heading = "Quote Post",
  onClose,
  onDone,
}: {
  subject: DiamondShareSubject;
  heading?: string;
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
      const tail = `${subject.message}\n${diamondShareUrl(subject.path)}`;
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
      aria-label={heading}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
          <h2 className="text-sm font-bold text-white">{heading}</h2>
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
          {/* Embedded subject preview */}
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/60 p-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-ink-700 text-[15px]">
              {subject.avatarUrl ? (
                <img src={subject.avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                subject.emoji ?? "💎"
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-bold text-white">{subject.title}</div>
              {subject.subtitle ? (
                <div className="truncate text-[11px] text-ink-400">{subject.subtitle}</div>
              ) : null}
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
