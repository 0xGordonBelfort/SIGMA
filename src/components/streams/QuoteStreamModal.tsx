"use client";

// QuoteStreamModal — "Quote Post" for a live stream. Opens a small composer with
// the stream embedded as a preview; posting creates a real stream-share post with
// the user's comment via POST /api/posts { streamId, body } (the same endpoint +
// `streamId` embed the main composer uses for stream shares). Portaled to <body>
// so it escapes the card's transform/overflow.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { LivePill } from "./LivePill";
import type { StreamShareTarget } from "@/lib/streams/liveTypes";

export function QuoteStreamModal({
  stream,
  onClose,
}: {
  // Minimal share shape — works for both live cards and replay cards.
  stream: StreamShareTarget;
  onClose: () => void;
}) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit() {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ streamId: stream.id, body: body.trim() || null }),
      });
      if (!res.ok) throw new Error("post failed");
      onClose();
    } catch {
      setError("Couldn't post that. Please try again.");
      setSending(false);
    }
  }

  if (!mounted) return null;

  const token = stream.token;
  const avatarSrc =
    token?.imageUrl ?? stream.host.avatarUrl ?? stream.backgroundUrl ?? null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-start justify-center bg-black/70 p-4 pt-[10vh] backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quote this live stream"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
          <h2 className="text-sm font-bold text-white">Quote this live</h2>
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
            maxLength={500}
            rows={3}
            placeholder="Add a comment…"
            className="w-full resize-none rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none"
          />

          {/* Embedded stream preview (what gets shared) */}
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/60 p-3">
            <Avatar
              src={avatarSrc}
              alt={stream.title}
              size={40}
              className="shrink-0 ring-1 ring-ink-700"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <LivePill />
                <span className="truncate text-[13px] font-bold text-white">
                  {stream.title}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[12px] text-ink-300">
                @{stream.host.username}
                {token && <span className="text-ink-400"> · ${token.ticker}</span>}
              </div>
            </div>
          </div>

          {error && (
            <p className="mt-2 text-xs font-medium text-rose-300">{error}</p>
          )}

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={submit}
              disabled={sending}
              className="inline-flex items-center gap-2 rounded-2xl bg-green-500 px-5 py-2 text-sm font-bold text-green-950 transition hover:bg-green-400 disabled:opacity-60"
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
