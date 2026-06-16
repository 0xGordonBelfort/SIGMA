"use client";

// LiveCardMenu — the ⋯ overflow menu in a live card's info area. Reuses the
// shared ItemActionsMenu (portaled dropdown) with three real actions:
//   • Repost      → POST /api/posts { streamId } (stream-share to your feed)
//   • Quote Post  → QuoteStreamModal → POST /api/posts { streamId, body }
//   • Send via DM → useShareDM() → recipient picker → /api/conversations message
// All three hit the platform's existing post / conversations APIs.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Quote, Repeat2, Send } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { QuoteStreamModal } from "./QuoteStreamModal";
import type { LiveStreamCardVM } from "@/lib/streams/liveTypes";

export function LiveCardMenu({ stream }: { stream: LiveStreamCardVM }) {
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [reposting, setReposting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      <ItemActionsMenu
        label={stream.title}
        triggerIcon={MoreHorizontal}
        actions={actions}
      />
      {quoteOpen && (
        <QuoteStreamModal stream={stream} onClose={() => setQuoteOpen(false)} />
      )}
      {dmModal}
      {mounted &&
        notice &&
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
