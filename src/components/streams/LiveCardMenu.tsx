"use client";

// LiveCardMenu — the ⋯ overflow menu in a live card's info area. Reuses the
// shared ItemActionsMenu (portaled dropdown) with three real actions:
//   • Repost      → POST /api/posts { streamId } (stream-share to your feed)
//   • Quote Post  → QuoteStreamModal → POST /api/posts { streamId, body }
//   • Send via DM → useShareDM() → recipient picker → /api/conversations message
// All three hit the platform's existing post / conversations APIs.
//
// Lazy-mounted: a live board can render dozens of cards, so until the user
// actually opens a card's menu we render ONLY a cheap ⋯ trigger button — no
// useShareDM, no ItemActionsMenu, no per-card modal/toast state. The first
// click mounts the real menu (LiveCardMenuActive) and auto-opens it in the same
// interaction (ItemActionsMenu has no defaultOpen), so it still feels like one
// click.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Quote, Repeat2, Send } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { QuoteStreamModal } from "./QuoteStreamModal";
import type { LiveStreamCardVM } from "@/lib/streams/liveTypes";

// Matches ItemActionsMenu's default trigger styling so the swap from this
// placeholder to the real menu's trigger is visually seamless.
const TRIGGER_CLASS =
  "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 hover:text-white hover:bg-white/5 transition";

export function LiveCardMenu({ stream }: { stream: LiveStreamCardVM }) {
  const [armed, setArmed] = useState(false);

  if (!armed) {
    return (
      <button
        type="button"
        onClick={(e) => {
          // Sits above the card's stretched link — don't navigate on open.
          e.preventDefault();
          e.stopPropagation();
          setArmed(true);
        }}
        aria-label={`More options for ${stream.title}`}
        title="More options"
        className={TRIGGER_CLASS}
      >
        <MoreHorizontal size={15} />
      </button>
    );
  }
  return <LiveCardMenuActive stream={stream} />;
}

function LiveCardMenuActive({ stream }: { stream: LiveStreamCardVM }) {
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [reposting, setReposting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Auto-open on mount so the click that armed us also opens the dropdown.
  // ItemActionsMenu owns its open state and exposes no defaultOpen, so we
  // forward a click to its trigger. Child effects run before this parent
  // effect, so ItemActionsMenu is already mounted; its setMounted + our
  // setOpen batch into one render, so the menu opens without a visible gap.
  useEffect(() => {
    wrapRef.current?.querySelector("button")?.click();
  }, []);

  function flash(msg: string) {
    setNotice(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 2600);
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  async function repost() {
    if (reposting) return;
    setReposting(true);
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ streamId: stream.id }),
      });
      flash(res.ok ? "Reposted to your feed" : "Couldn't repost. Try again.");
    } catch {
      flash("Couldn't repost. Try again.");
    } finally {
      setReposting(false);
    }
  }

  function sendDM() {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/streams/${stream.id}`
        : `/streams/${stream.id}`;
    shareViaDM({
      title: stream.title,
      subtitle: `@${stream.host.username}${
        stream.token ? ` · $${stream.token.ticker}` : ""
      }`,
      avatarUrl: stream.token?.imageUrl ?? stream.host.avatarUrl ?? undefined,
      message: `Check out this live stream — ${stream.title}\n${url}`,
    });
  }

  const actions = [
    { label: "Repost", icon: Repeat2, onClick: repost },
    { label: "Quote Post", icon: Quote, onClick: () => setQuoteOpen(true) },
    { label: "Send via DM", icon: Send, onClick: sendDM },
  ];

  return (
    <>
      {/* The contents span is just an anchor for the auto-open ref — it adds no
          box, so the trigger's layout is unchanged. */}
      <span ref={wrapRef} className="contents">
        <ItemActionsMenu
          label={stream.title}
          triggerIcon={MoreHorizontal}
          actions={actions}
        />
      </span>
      {quoteOpen && (
        <QuoteStreamModal stream={stream} onClose={() => setQuoteOpen(false)} />
      )}
      {dmModal}
      {/* Only mounts after a client click, so document.body is always ready. */}
      {notice &&
        createPortal(
          <div
            className="pointer-events-none fixed inset-x-0 bottom-6 z-[320] flex justify-center px-4"
            role="status"
          >
            <div className="rounded-full border border-ink-700 bg-ink-800 px-4 py-2 text-sm font-semibold text-white shadow-2xl">
              {notice}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
