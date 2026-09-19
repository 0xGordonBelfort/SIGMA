"use client";

// Bag Work — the abandon (reason) + submit (proof) prompt modal.
// Standard Sigma modal shell: fixed inset-0, blurred backdrop, ESC-to-close,
// body-scroll lock. One component, two modes.

import { useEffect, useState } from "react";
import { X, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BountyVM } from "@/lib/bagwork/types";

export type ActionModalMode = "abandon" | "submit";

export interface ActionModalPayload {
  reason?: string;
  submissionUrl?: string;
  submissionNote?: string;
}

export function BountyActionModal({
  mode,
  bounty,
  onClose,
  onConfirm,
}: {
  mode: ActionModalMode;
  bounty: BountyVM;
  onClose: () => void;
  onConfirm: (payload: ActionModalPayload) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, busy]);

  const abandon = mode === "abandon";
  const canConfirm = abandon ? reason.trim().length >= 3 : url.trim().length > 0 || note.trim().length > 0;

  async function confirm() {
    if (!canConfirm || busy) return;
    // Pre-validate the proof link: the server requires a strict absolute
    // URL (zod .url()). Forgive a missing scheme by assuming https://, but
    // fail inline — never ship a body the route is guaranteed to reject.
    let submissionUrl: string | undefined;
    if (!abandon && url.trim()) {
      const raw = url.trim();
      const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        submissionUrl = new URL(candidate).toString();
      } catch {
        setError("That link isn't a valid URL — e.g. https://drive.google.com/…");
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(
        abandon
          ? { reason: reason.trim() }
          : { submissionUrl, submissionNote: note.trim() || undefined }
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center px-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div className="relative w-full max-w-md rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        <div className="flex items-center justify-between border-b border-ink-700 px-5 py-4">
          <h3 className="text-base font-bold text-white">
            {abandon ? "Abandon this bounty?" : "Submit your work"}
          </h3>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <p className="text-[13px] leading-relaxed text-ink-400">
            {abandon ? (
              <>Tell the poster why you&apos;re stepping off <span className="font-semibold text-ink-200">“{bounty.title}”</span>. It reopens for the next person.</>
            ) : (
              <>Attach proof for <span className="font-semibold text-ink-200">“{bounty.title}”</span>. The poster reviews it before you can redeem the reward.</>
            )}
          </p>

          {abandon ? (
            <textarea
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ran out of time this week — someone faster should grab it."
              className="h-24 w-full resize-none rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 text-[13px] text-white placeholder:text-ink-500 focus:border-white/25 focus:outline-none"
            />
          ) : (
            <>
              <input
                autoFocus
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://link-to-your-deliverable"
                className="h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-[13px] text-white placeholder:text-ink-500 focus:border-white/25 focus:outline-none"
              />
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note for the poster…"
                className="h-20 w-full resize-none rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 text-[13px] text-white placeholder:text-ink-500 focus:border-white/25 focus:outline-none"
              />
            </>
          )}

          {abandon ? (
            <div className="flex items-start gap-2 rounded-xl bg-amber-400/8 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-200 ring-1 ring-inset ring-amber-400/25">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-300" />
              Frequent abandons can affect your standing on the board.
            </div>
          ) : null}

          {error ? <p className="text-[12px] font-semibold text-rose-300">{error}</p> : null}
        </div>

        <div className="flex justify-end gap-2.5 border-t border-ink-700 px-5 py-4">
          <button
            type="button"
            onClick={() => !busy && onClose()}
            className="inline-flex h-10 items-center rounded-full bg-transparent px-4 text-sm font-bold text-ink-300 transition hover:bg-ink-700 hover:text-white"
          >
            {abandon ? "Keep working" : "Cancel"}
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={!canConfirm || busy}
            className={cn(
              "inline-flex h-10 items-center rounded-full px-5 text-sm font-bold transition active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none",
              abandon
                ? "bg-rose-500/15 text-rose-200 ring-1 ring-inset ring-rose-500/40 hover:bg-rose-500/25"
                : "bg-green-500 text-black hover:bg-green-400"
            )}
          >
            {busy ? "Working…" : abandon ? "Abandon & reopen" : "Submit work"}
          </button>
        </div>
      </div>
    </div>
  );
}
