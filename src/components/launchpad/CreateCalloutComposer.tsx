"use client";

// CreateCalloutComposer — the standalone "Create Callout" composer opened from
// the left-nav Create menu (?create=callout). A callout needs a SUBJECT (a
// token or a prediction market), so this is a search-and-pick picker that fires
// the already-verified POST /api/callouts. Mirrors the bottom-sheet chrome of
// CreatePredictionComposer for consistency.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Megaphone, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { setCalloutCooldown } from "@/lib/launchpad/useCalloutCooldown";

export interface CalloutSubject {
  kind: "TOKEN" | "MARKET";
  /** mint (TOKEN) or market id (MARKET) — sent as subjectId. */
  id: string;
  name: string;
  /** ticker (TOKEN) or category (MARKET). */
  sublabel?: string | null;
  imageUrl?: string | null;
  emoji?: string | null;
}

const COOLDOWN_MS = 6 * 60 * 60 * 1000;

function fmtCooldown(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.round((ms % 3_600_000) / 60_000);
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function CreateCalloutComposer({
  open,
  onClose,
  subjects,
}: {
  open: boolean;
  onClose: () => void;
  subjects: CalloutSubject[];
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"ALL" | "TOKEN" | "MARKET">("ALL");
  const [selected, setSelected] = useState<CalloutSubject | null>(null);
  const [quote, setQuote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; reward: number } | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setFilter("ALL");
    setSelected(null);
    setQuote("");
    setSubmitting(false);
    setError(null);
    setDone(null);
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, submitting]);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    []
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return subjects
      .filter((s) => (filter === "ALL" ? true : s.kind === filter))
      .filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          (s.sublabel ?? "").toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [subjects, query, filter]);

  async function submit() {
    if (!selected || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/callouts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subjectKind: selected.kind,
          subjectId: selected.id,
          subjectName: selected.name,
          ...(quote.trim() ? { quote: quote.trim() } : {}),
        }),
      });
      if (res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as {
          remainingMs?: number;
        };
        const remaining = data.remainingMs ?? COOLDOWN_MS;
        // Sync the SHARED countdown store so every 📣 button greys out —
        // this composer used to skip it, leaving stale Call buttons live.
        setCalloutCooldown(remaining);
        setError(
          `On cooldown — you can call again in ${fmtCooldown(remaining)}.`
        );
        return;
      }
      if (!res.ok) {
        setError("Couldn't record your call — try again.");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { reward?: number };
      setCalloutCooldown(COOLDOWN_MS);
      setDone({ name: selected.name, reward: data.reward ?? 100 });
      closeTimer.current = setTimeout(() => onClose(), 2200);
    } catch {
      setError("Network error — try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <>
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/65 backdrop-blur-md transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => !submitting && onClose()}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create a callout"
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] rounded-t-[28px] bg-ink-900",
          "flex flex-col max-h-[88dvh] mx-auto max-w-[520px]",
          "transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow:
            "0 -24px 64px -12px rgba(0,0,0,0.78), 0 0 36px -8px rgba(74,222,128,0.2)",
        }}
      >
        <div className="flex items-center justify-center pt-2.5 pb-1 shrink-0">
          <div className="h-[5px] w-12 rounded-full bg-ink-600/80" />
        </div>

        <div className="shrink-0 px-5 pt-1.5 pb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[20px] font-extrabold tracking-tight text-white inline-flex items-center gap-2">
              <Megaphone size={17} className="text-green-300" />
              Make a callout
            </h2>
            <p className="text-[12.5px] text-ink-300 mt-1 leading-snug">
              Call a token or market — earn Diamond Points as it climbs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose()}
            aria-label="Close"
            className="h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white bg-ink-800/70 hover:bg-ink-700 border border-ink-700/60 transition shrink-0"
          >
            <X size={15} />
          </button>
        </div>

        {done ? (
          <div className="flex-1 overflow-y-auto px-6 py-8 flex flex-col items-center text-center">
            <div
              className="h-16 w-16 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/40 mb-4"
              style={{ boxShadow: "0 0 32px -6px rgba(74,222,128,0.5)" }}
            >
              <Check size={28} className="text-green-300" />
            </div>
            <h3 className="text-[18px] font-extrabold text-white">📣 Called!</h3>
            <p className="text-[13px] text-ink-300 mt-1.5 max-w-[320px]">
              You called{" "}
              <span className="font-semibold text-white">{done.name}</span> ·{" "}
              <span className="font-bold text-green-300">+{done.reward}</span>{" "}
              Diamond Points. Now climb, baby, climb 🚀
            </p>
          </div>
        ) : (
          <div className="flex flex-col flex-1 min-h-0">
            {/* Search + filter */}
            <div className="shrink-0 px-5 pb-2 space-y-2">
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search tokens & markets…"
                  className="w-full rounded-2xl bg-ink-950/60 border border-ink-700/70 pl-9 pr-3 py-2.5 text-[14px] text-white placeholder-ink-500 focus:outline-none focus:border-green-400/60"
                />
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-ink-950/60 border border-ink-700/60">
                {(["ALL", "TOKEN", "MARKET"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={cn(
                      "py-1.5 rounded-lg text-[12px] font-bold transition",
                      filter === f
                        ? "bg-ink-700 text-white"
                        : "text-ink-400 hover:text-ink-200"
                    )}
                  >
                    {f === "ALL" ? "All" : f === "TOKEN" ? "Tokens" : "Markets"}
                  </button>
                ))}
              </div>
            </div>

            {/* Subject list */}
            <div className="flex-1 overflow-y-auto px-5 py-1 space-y-1">
              {results.length === 0 ? (
                <p className="text-center text-[13px] text-ink-500 py-10">
                  No matches.
                </p>
              ) : (
                results.map((s) => {
                  const on = selected?.kind === s.kind && selected?.id === s.id;
                  return (
                    <button
                      key={`${s.kind}:${s.id}`}
                      type="button"
                      onClick={() => setSelected(s)}
                      className={cn(
                        "w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 border transition text-left",
                        on
                          ? "bg-green-500/10 border-green-400/50"
                          : "bg-ink-900/40 border-ink-700/60 hover:border-ink-600"
                      )}
                    >
                      <span className="h-9 w-9 rounded-xl overflow-hidden shrink-0 bg-ink-800 inline-flex items-center justify-center text-[16px]">
                        {s.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={s.imageUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span>{s.emoji ?? "📣"}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-bold text-white truncate leading-tight">
                          {s.name}
                        </span>
                        {s.sublabel && (
                          <span className="block text-[11px] text-ink-400 truncate mt-0.5">
                            {s.sublabel}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-[9.5px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full",
                          s.kind === "TOKEN"
                            ? "bg-sky-500/15 text-sky-300"
                            : "bg-violet-500/15 text-violet-300"
                        )}
                      >
                        {s.kind}
                      </span>
                      {on && <Check size={16} className="text-green-300 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer CTA */}
            <div className="shrink-0 px-5 pt-2 pb-4 space-y-2">
              {/* Quote-first: the thesis field appears once a subject is
                  picked — recorded with the call (Callout.quote). */}
              {selected && !done && (
                <textarea
                  value={quote}
                  onChange={(e) => setQuote(e.target.value.slice(0, 280))}
                  placeholder="Add your thesis (optional)…"
                  rows={2}
                  maxLength={280}
                  aria-label="Call thesis"
                  className="w-full resize-none rounded-2xl bg-ink-900/40 border border-ink-700/60 px-3 py-2.5 text-[13.5px] text-white placeholder:text-ink-500 outline-none focus:border-ink-500 transition"
                />
              )}
              {error && (
                <p className="text-[12.5px] text-red-300 text-center">{error}</p>
              )}
              <button
                type="button"
                onClick={submit}
                disabled={!selected || submitting}
                className={cn(
                  "w-full rounded-2xl py-3.5 text-[14px] font-extrabold tracking-tight transition-all duration-200 inline-flex items-center justify-center gap-2",
                  !selected || submitting
                    ? "bg-green-500/15 border border-green-500/25 text-green-300/70 cursor-not-allowed"
                    : "bg-gradient-to-b from-green-400 to-green-500 text-black border border-green-300/60 hover:from-green-300 hover:to-green-400 active:scale-[0.985]"
                )}
                style={
                  !selected || submitting
                    ? undefined
                    : {
                        boxShadow:
                          "0 10px 28px -8px rgba(74,222,128,0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
                      }
                }
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Calling…
                  </>
                ) : selected ? (
                  <>
                    <Megaphone size={15} />
                    Call {selected.name}
                  </>
                ) : (
                  "Pick a token or market"
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </>,
    document.body
  );
}
