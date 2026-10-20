"use client";

// PinCommunitiesModal — the picker behind the profile's ＋ control (item 9).
// Choose which of the communities you have actually joined to pin under your
// bio as design bubbles — max two pinned communities (the cap is on how many
// you pin, not on a community's size).
//
// PUT /api/me/communities saves the whole selection (ProfilePinnedCommunity)
// and the profile reads it back, so a save closes the picker and refreshes
// the page's chips (onSaved). Where the pin table is not provisioned the PUT
// answers 503 NOT_PROVISIONED and this modal says "not saved" — it never
// closes on a save that did not happen.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Users, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { formatCount } from "@/lib/streams/format";
import { MAX_PINNED_COMMUNITIES, pinCapWord } from "@/lib/profile/pinCap";

interface CommunityOption {
  mint: string;
  name: string;
  ticker: string | null;
  imageUrl: string | null;
  memberCount: number;
  creatorHandle: string;
}

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "not-provisioned"; message: string }
  | { kind: "error"; message: string };

export function PinCommunitiesModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** After the server confirmed the save — the profile re-reads its chips. */
  onSaved?: () => void;
}) {
  const [options, setOptions] = useState<CommunityOption[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [max, setMax] = useState(MAX_PINNED_COMMUNITIES);
  const [loadError, setLoadError] = useState(false);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // The picker stays mounted while closed (ProfileHeader renders it for
    // the owner at all times), so every open starts clean: no Save spinner
    // or banner left over from the last session, and no stale options to
    // toggle (or save again) before this open's GET answers.
    setLoadError(false);
    setSave({ kind: "idle" });
    setOptions(null);
    fetch("/api/me/communities", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("load"))))
      .then(
        (data: { options?: CommunityOption[]; pinned?: string[]; max?: number }) => {
          if (cancelled) return;
          setOptions(data.options ?? []);
          setSelected(data.pinned ?? []);
          if (typeof data.max === "number") setMax(data.max);
        }
      )
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  function toggle(mint: string) {
    setSave({ kind: "idle" });
    setSelected((cur) =>
      cur.includes(mint)
        ? cur.filter((m) => m !== mint)
        : // At the cap the oldest pick drops out, so the control never dead-ends
          // on a full selection the user has to undo first.
          [...cur, mint].slice(-max)
    );
  }

  async function handleSave() {
    setSave({ kind: "saving" });
    try {
      const res = await fetch("/api/me/communities", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mints: selected }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setSave({ kind: "idle" });
        onSaved?.();
        onClose();
        return;
      }
      if (res.status === 503 && data?.error === "NOT_PROVISIONED") {
        setSave({
          kind: "not-provisioned",
          message:
            data.message ??
            "Pinned communities aren't available yet, so this selection was checked but not saved.",
        });
        return;
      }
      setSave({
        kind: "error",
        message:
          data?.error === "NOT_A_MEMBER"
            ? "You can only pin a community you have joined."
            : "Couldn't save that selection. Try again.",
      });
    } catch {
      setSave({ kind: "error", message: "Couldn't reach the server." });
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70"
      />
      <div
        ref={frameRef}
        role="dialog"
        aria-modal="true"
        aria-label="Pin communities to your profile"
        className="relative w-full max-w-[420px] overflow-hidden rounded-3xl border border-ink-600 bg-ink-800 shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]"
        style={{
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
        }}
      >
        <div className="flex items-start justify-between gap-3 border-b border-ink-700/60 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-white">
              Pin communities
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-400">
              They show under your bio — max {pinCapWord(max)} pinned
              communities.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-ink-300 transition hover:text-white active:scale-95"
          >
            <X size={13} />
          </button>
        </div>

        <div className="max-h-[46vh] overflow-y-auto px-3 py-3">
          {options === null && !loadError && (
            <p className="px-2 py-8 text-center text-[13px] text-ink-400">
              Loading your communities…
            </p>
          )}
          {loadError && (
            <p className="px-2 py-8 text-center text-[13px] text-ink-400">
              Couldn&apos;t load your communities.
            </p>
          )}
          {options?.length === 0 && (
            <p className="px-2 py-8 text-center text-[13px] text-ink-500">
              You haven&apos;t joined any communities yet — join one and it&apos;ll
              show up here to pin.
            </p>
          )}
          {options?.map((c) => {
            const on = selected.includes(c.mint);
            return (
              <button
                key={c.mint}
                type="button"
                onClick={() => toggle(c.mint)}
                aria-pressed={on}
                className={`group flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                  on
                    ? "border-green-400/50 bg-green-400/[0.08]"
                    : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]"
                }`}
              >
                <Avatar
                  src={c.imageUrl}
                  alt={c.name}
                  size={36}
                  className="!rounded-lg shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-extrabold leading-tight text-white">
                    {c.ticker ? `$${c.ticker}` : c.name}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5">
                    <span className="truncate text-[10.5px] font-semibold text-blue-400">
                      @{c.creatorHandle}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] font-semibold tabular-nums text-ink-400">
                      <Users size={9} aria-hidden />
                      {formatCount(c.memberCount)}
                    </span>
                  </span>
                </span>
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                    on
                      ? "border-green-400 bg-green-400 text-black"
                      : "border-white/20 text-transparent"
                  }`}
                >
                  <Check size={12} strokeWidth={3} />
                </span>
              </button>
            );
          })}
        </div>

        {save.kind === "not-provisioned" && (
          <p className="mx-5 mb-3 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-3 py-2 text-[12px] text-amber-200">
            Checked, but <span className="font-bold">not saved</span>.{" "}
            {save.message}
          </p>
        )}
        {save.kind === "error" && (
          <p className="mx-5 mb-3 rounded-lg border border-red-400/30 bg-red-400/[0.07] px-3 py-2 text-[12px] text-red-200">
            {save.message}
          </p>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-ink-700/60 px-5 py-3">
          <span className="text-[12px] tabular-nums text-ink-400">
            {/* Counted only once this open's GET has answered — never the
                last session's selection. */}
            {options === null ? "—" : selected.length} / {max} pinned communities
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[12px] font-semibold text-ink-200 transition hover:text-white active:scale-95"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={save.kind === "saving" || options === null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-500 px-3 py-1.5 text-[12px] font-extrabold text-black transition hover:bg-green-400 active:scale-95 disabled:opacity-60"
            >
              {save.kind === "saving" && (
                <Loader2 size={12} className="animate-spin" />
              )}
              Save
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
