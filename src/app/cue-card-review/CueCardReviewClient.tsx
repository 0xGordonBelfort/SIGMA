"use client";

// Cue Card Review — internal design-QA tool. Cycle every card variant one at a
// time on a neutral backdrop, Approve (capturing the live layout) or Reject
// (flagging for redesign). State persists to localStorage AND, on each
// decision, POSTs to /api/cue-card-review which merges the outcome into the
// canonical src/lib/cuecards/reviewedCardSpecs.ts that the app imports.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { PreviewPtsCounter } from "@/components/collections/PreviewPtsCounter";
import {
  reviewCardBaseSpecById,
  type CapturedComputed,
  type ReviewOutcome,
  type ReviewStatus,
} from "@/lib/cuecards/reviewCardBaseSpecs";
import { reviewVariants, openReviewItems } from "./catalog";
import {
  SurfaceMockup,
  LiveRoomBackdrop,
  isLiveRoomVariant,
  liveRoomPositionCaption,
} from "./SurfaceMockup";

const LS_KEY = "sigma:cue-card-review:v1";

type OutcomeMap = Record<string, ReviewOutcome>;

function loadOutcomes(): OutcomeMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    return raw ? (JSON.parse(raw) as OutcomeMap) : {};
  } catch {
    return {};
  }
}

const STATUS_TONE: Record<ReviewStatus, string> = {
  pending: "text-ink-400 border-white/15 bg-white/5",
  approved: "text-emerald-300 border-emerald-400/40 bg-emerald-400/10",
  "needs-redesign": "text-amber-300 border-amber-400/40 bg-amber-400/10",
  removed: "text-slate-300 border-slate-400/40 bg-slate-400/10",
  rejected: "text-rose-300 border-rose-400/40 bg-rose-400/10",
};

const STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: "pending",
  approved: "approved",
  "needs-redesign": "needs redesign",
  removed: "old / to be removed",
  rejected: "rejected",
};

// The three decisions that carry a shared reviewer comment (Approve carries
// none). "removed" + "needs-redesign" REQUIRE a comment; "rejected" is optional.
const COMMENT_STATUSES = ["needs-redesign", "removed", "rejected"] as const;
type CommentStatus = (typeof COMMENT_STATUSES)[number];
const COMMENT_REQUIRED: ReadonlySet<CommentStatus> = new Set([
  "needs-redesign",
  "removed",
]);

// The statuses surfaced in the flagged list, in the order their groups render.
const FLAGGED_STATUSES: CommentStatus[] = ["needs-redesign", "removed", "rejected"];

// The three comment-carrying decision buttons (Approve is rendered separately).
const DECISION_BTNS: { status: CommentStatus; label: string; cls: string; active: string }[] = [
  {
    status: "needs-redesign",
    label: "Needs redesign",
    cls: "border-amber-400/50 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20",
    active: "ring-2 ring-amber-400/70",
  },
  {
    status: "removed",
    label: "Old / remove",
    cls: "border-slate-400/50 bg-slate-500/10 text-slate-200 hover:bg-slate-500/20",
    active: "ring-2 ring-slate-300/70",
  },
  {
    status: "rejected",
    label: "Reject",
    cls: "border-rose-400/50 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20",
    active: "ring-2 ring-rose-400/70",
  },
];

export function CueCardReviewClient() {
  const [mounted, setMounted] = useState(false);
  // Top-level tab: the linear variant reviewer vs. the "Open Items" gallery
  // (the four still-open variants shown in their real surrounding UI).
  const [view, setView] = useState<"variants" | "open">("variants");
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<OutcomeMap>({});
  // Which commented decision (needs-redesign / removed / rejected) is currently
  // being composed for the current variant; null = no comment panel open.
  const [pending, setPending] = useState<CommentStatus | null>(null);
  const [comment, setComment] = useState("");
  const [serverNote, setServerNote] = useState<string | null>(null);
  const cardHostRef = useRef<HTMLDivElement | null>(null);

  const total = reviewVariants.length;
  const current = reviewVariants[index]!;
  const currentOutcome = outcomes[current.id];
  const baseSpec = reviewCardBaseSpecById[current.id]!;

  // Restore persisted outcomes on mount (client-only → no hydration diff).
  useEffect(() => {
    setOutcomes(loadOutcomes());
    setMounted(true);
  }, []);

  const persistLocal = useCallback((next: OutcomeMap) => {
    try {
      window.localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* storage full / disabled — in-memory state still holds for the session */
    }
  }, []);

  const persistServer = useCallback(
    async (id: string, outcome: ReviewOutcome) => {
      try {
        const res = await fetch("/api/cue-card-review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...outcome }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setServerNote("Saved to reviewedCardSpecs.ts (canonical) + localStorage");
      } catch {
        setServerNote("Saved to localStorage only — file write unavailable");
      }
    },
    [],
  );

  const setOutcome = useCallback(
    (id: string, outcome: ReviewOutcome) => {
      setOutcomes((prev) => {
        const next = { ...prev, [id]: outcome };
        persistLocal(next);
        return next;
      });
      void persistServer(id, outcome);
    },
    [persistLocal, persistServer],
  );

  const captureComputed = useCallback((): CapturedComputed | undefined => {
    const node = cardHostRef.current?.firstElementChild as HTMLElement | null;
    if (!node) return undefined;
    const r = node.getBoundingClientRect();
    const cs = window.getComputedStyle(node);
    return {
      width: Math.round(r.width),
      height: Math.round(r.height),
      borderRadius: cs.borderRadius,
      padding: cs.padding,
      backgroundColor: cs.backgroundColor,
      boxShadow: cs.boxShadow === "none" ? "none" : cs.boxShadow.slice(0, 80),
      capturedAt: new Date().toISOString(),
    };
  }, []);

  const approve = useCallback(() => {
    setOutcome(current.id, {
      status: "approved",
      approvedAt: new Date().toISOString(),
      capturedComputed: captureComputed(),
    });
    setPending(null);
    setComment("");
  }, [current.id, captureComputed, setOutcome]);

  // Open (or toggle-closed) the comment panel for one of the commented
  // decisions, pre-seeding the box with any comment already stored.
  const startDecision = useCallback(
    (s: CommentStatus) => {
      setPending((cur) => {
        if (cur === s) return null;
        const existing = outcomes[current.id];
        setComment(existing?.comment ?? existing?.rejectionNote ?? "");
        return s;
      });
    },
    [current.id, outcomes],
  );

  const confirmDecision = useCallback(() => {
    if (!pending) return;
    const trimmed = comment.trim();
    if (COMMENT_REQUIRED.has(pending) && !trimmed) return;
    setOutcome(current.id, {
      status: pending,
      comment: trimmed || undefined,
    });
    setPending(null);
    setComment("");
  }, [pending, comment, current.id, setOutcome]);

  const go = useCallback(
    (dir: 1 | -1) => {
      setPending(null);
      setComment("");
      setServerNote(null);
      setIndex((i) => (i + dir + total) % total);
    },
    [total],
  );

  // Keyboard shortcuts (ignored while typing a comment).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (view !== "variants") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "a" || e.key === "A") approve();
      else if (e.key === "n" || e.key === "N") startDecision("needs-redesign");
      else if (e.key === "o" || e.key === "O") startDecision("removed");
      else if (e.key === "r" || e.key === "R") startDecision("rejected");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, approve, startDecision, view]);

  const reviewedCount = useMemo(
    () => Object.values(outcomes).filter((o) => o.status !== "pending").length,
    [outcomes],
  );
  // Everything flagged (needs-redesign / removed / rejected), grouped by status.
  const flaggedByStatus = useMemo(() => {
    const groups: Record<CommentStatus, { v: (typeof reviewVariants)[number]; o: ReviewOutcome }[]> =
      { "needs-redesign": [], removed: [], rejected: [] };
    for (const v of reviewVariants) {
      const o = outcomes[v.id];
      if (o && (COMMENT_STATUSES as readonly string[]).includes(o.status)) {
        groups[o.status as CommentStatus].push({ v, o });
      }
    }
    return groups;
  }, [outcomes]);
  const flaggedCount = useMemo(
    () =>
      FLAGGED_STATUSES.reduce((n, s) => n + flaggedByStatus[s].length, 0),
    [flaggedByStatus],
  );

  const exportJson = useCallback(() => {
    const merged = reviewVariants.map((v) => {
      const base = reviewCardBaseSpecById[v.id]!;
      const o = outcomes[v.id];
      return { ...base, ...(o ?? {}), status: o?.status ?? "pending" };
    });
    const blob = new Blob([JSON.stringify(merged, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "reviewedCardSpecs.json";
    a.click();
    URL.revokeObjectURL(url);
  }, [outcomes]);

  const status: ReviewStatus = currentOutcome?.status ?? "pending";
  const pct = Math.round((reviewedCount / total) * 100);

  return (
    <div className="min-h-screen bg-[#0a0c0f] text-white">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#0a0c0f]/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-4 px-6 py-3">
          <div className="text-sm font-black uppercase tracking-widest text-emerald-400">
            Cue Card Review
          </div>
          <div className="text-xs text-ink-500">
            dev-only design QA · {total} variants
          </div>
          {/* Tab toggle — linear reviewer vs. the Open Items gallery. */}
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/5 p-0.5">
            <button
              onClick={() => setView("variants")}
              className={
                "rounded-md px-2.5 py-1 text-xs font-semibold transition " +
                (view === "variants"
                  ? "bg-white/10 text-white"
                  : "text-ink-400 hover:text-ink-200")
              }
            >
              Variants
            </button>
            <button
              onClick={() => setView("open")}
              className={
                "rounded-md px-2.5 py-1 text-xs font-semibold transition " +
                (view === "open"
                  ? "bg-amber-400/20 text-amber-200"
                  : "text-ink-400 hover:text-ink-200")
              }
            >
              Open Items · {openReviewItems.length}
            </button>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {/* Variant counter — PERSISTENTLY rendered here in the sticky
                header. It is never gated on mounted/loading/transition state
                and never sits in the reflowing label row below, so the index
                stays put (no flicker/disappear) while cycling Prev/Next.
                tabular-nums keeps the digit widths stable too. */}
            {view === "variants" && (
              <div className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-bold tabular-nums">
                <span className="text-emerald-300">{index + 1}</span>
                <span className="text-ink-500"> / {total}</span>
              </div>
            )}
            <button
              onClick={exportJson}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-ink-200 hover:bg-white/10"
            >
              Export JSON
            </button>
          </div>
        </div>
        {/* Progress bar (variant reviewer only). */}
        {view === "variants" && (
          <div className="mx-auto max-w-[1200px] px-6 pb-3">
            <div className="mb-1 flex items-center justify-between text-[11px] text-ink-400">
              <span>
                {reviewedCount} of {total} variants reviewed
              </span>
              <span>{pct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1200px] px-6 py-5">
        {view === "open" ? (
          <OpenItemsView mounted={mounted} />
        ) : (
          <>
        {/* Card label + category — LOCKED to a single line (h-9, no wrap) so a
            long label never reflows the row and shifts everything below on
            Prev/Next. The label truncates; full label is always readable in
            the sticky header counter context + spec panel. */}
        <div className="mb-3 flex h-9 items-center gap-3">
          <span className="shrink-0 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
            {current.category}
          </span>
          <h1 className="min-w-0 flex-1 truncate text-lg font-bold" title={current.label}>
            {current.label}
          </h1>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${STATUS_TONE[status]}`}
          >
            {STATUS_LABEL[status]}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_320px]">
          {/* LEFT: the card rendered CRISP inside a faint wireframe of its real
              surrounding UI (SurfaceMockup) — the visual "where it appears".
              The stage is a FIXED 560px box the mockup fills; it never resizes
              per card, so navigation can't shift anything. Tall cards clip
              inside the box (overflow-hidden) rather than push the page. */}
          <div>
            {/* Anchor-click guard: neutralize whole-card <a>/Link navigation so
                a stray click can't lose the review page. Buttons still work. */}
            <div
              onClickCapture={(e) => {
                const a = (e.target as HTMLElement).closest("a[href]");
                if (a) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              className="relative h-[560px] overflow-hidden rounded-2xl border border-white/10 bg-[#12151a]"
            >
              {mounted ? (
                <>
                  {/* The REAL Live Room, mounted once + faded, shown only for
                      Live Room variants (visibility toggles; it never
                      remounts). Non-Live-Room variants keep their own faint
                      surface wireframe and this stays hidden behind it. */}
                  <LiveRoomBackdrop
                    active={isLiveRoomVariant(current.id, current.category)}
                  />
                  <SurfaceMockup
                    variantId={current.id}
                    category={current.category}
                    slotWidth={current.renderWidth}
                  >
                    {/* `relative` so absolutely-positioned overlay cards (the
                        PinnedOverlayBubble / AgentPinnedBubble family) anchor to
                        THIS render-width box; ref captures the real card's
                        computed layout on approval. */}
                    <div
                      className="relative"
                      style={{ width: current.renderWidth }}
                      ref={cardHostRef}
                    >
                      {current.render()}
                    </div>
                  </SurfaceMockup>
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-ink-500">
                  Loading card…
                </div>
              )}
            </div>
            {/* Quick pointer under the stage — clamped to 2 lines (fixed h-9)
                so a long context string can never reflow the decision bar
                below. The full, untruncated context is in the aside. */}
            <p className="mt-2 line-clamp-2 h-9 text-[11px] leading-snug text-ink-400">
              <span className="font-bold text-sky-300">📍 Where it appears — </span>
              {/* For Live Room variants, the precise in-room position (the real
                  room is shown live behind the card); the full grep-verified
                  mount context stays in the aside. */}
              {liveRoomPositionCaption(current.id) ?? baseSpec.context}
            </p>
          </div>

          {/* RIGHT: spec + controls — FIXED 560px height with internal scroll,
              so the variable-length spec / context / captured / comment blocks
              are absorbed here (grid row is always exactly 560px, never grows
              or shrinks between variants). */}
          <aside className="flex h-[560px] flex-col gap-3 overflow-y-auto pr-1">
            <div className="rounded-2xl border border-white/10 bg-[#12151a] p-4">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-500">
                Authored spec
              </div>
              <dl className="space-y-2 text-xs">
                <SpecRow k="Aspect" v={baseSpec.aspectRatio} />
                <SpecRow k="Layout" v={baseSpec.layout} />
                <SpecRow k="Spacing" v={baseSpec.spacing} />
                <SpecRow k="Typography" v={baseSpec.typography} />
                <SpecRow k="Colors" v={baseSpec.colors} />
                <SpecRow k="Hover" v={baseSpec.hoverStates} />
                <SpecRow k="Metrics" v={baseSpec.metricPlacement} />
                {baseSpec.note ? (
                  <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-[11px] text-amber-300">
                    Note: {baseSpec.note}
                  </div>
                ) : null}
              </dl>
            </div>

            {/* WHERE IT APPEARS — the real mount site(s) for this variant, plus
                any dev preview route that shows it live. Sourced from the
                hand-authored, grep-verified baseSpec.context. */}
            <div className="rounded-2xl border border-sky-400/25 bg-sky-400/[0.06] p-4">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                <span aria-hidden>📍</span> Where it appears
              </div>
              <p className="text-xs leading-relaxed text-ink-200">
                {baseSpec.context}
              </p>
            </div>

            {currentOutcome?.capturedComputed ? (
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-400/5 p-4">
                <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                  Captured on approval
                </div>
                <dl className="space-y-1.5 text-xs">
                  <SpecRow
                    k="Size"
                    v={`${currentOutcome.capturedComputed.width} × ${currentOutcome.capturedComputed.height} px`}
                  />
                  <SpecRow k="Radius" v={currentOutcome.capturedComputed.borderRadius} />
                  <SpecRow k="Padding" v={currentOutcome.capturedComputed.padding} />
                  <SpecRow k="Bg" v={currentOutcome.capturedComputed.backgroundColor} />
                  <SpecRow k="Shadow" v={currentOutcome.capturedComputed.boxShadow} />
                </dl>
              </div>
            ) : null}

            {currentOutcome &&
            (COMMENT_STATUSES as readonly string[]).includes(currentOutcome.status) &&
            (currentOutcome.comment || currentOutcome.rejectionNote) ? (
              <div
                className={`rounded-2xl border p-4 text-xs ${STATUS_TONE[currentOutcome.status]}`}
              >
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wider">
                  {STATUS_LABEL[currentOutcome.status]} — comment
                </div>
                {currentOutcome.comment ?? currentOutcome.rejectionNote}
              </div>
            ) : null}

            {serverNote ? (
              <div className="text-[11px] text-ink-500">{serverNote}</div>
            ) : null}
          </aside>
        </div>

        {/* Decision controls — all four decisions */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            onClick={() => go(-1)}
            className="rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-semibold hover:bg-white/10"
          >
            ← Prev
          </button>
          <button
            onClick={approve}
            className="rounded-xl bg-emerald-500 px-7 py-3 text-sm font-black uppercase tracking-wide text-black hover:bg-emerald-400"
          >
            Approve
          </button>
          {DECISION_BTNS.map((b) => (
            <button
              key={b.status}
              onClick={() => startDecision(b.status)}
              className={`rounded-xl border px-5 py-3 text-sm font-bold ${b.cls} ${
                pending === b.status ? b.active : ""
              }`}
            >
              {b.label}
            </button>
          ))}
          <button
            onClick={() => go(1)}
            className="ml-auto rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-semibold hover:bg-white/10"
          >
            Next →
          </button>
        </div>

        {pending ? (
          <div
            className={`mt-4 rounded-2xl border p-4 ${STATUS_TONE[pending]}`}
          >
            <label className="mb-2 block text-[11px] font-bold uppercase tracking-wider">
              {STATUS_LABEL[pending]} — comment
              {COMMENT_REQUIRED.has(pending) ? " (required)" : " (optional)"}
            </label>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              placeholder={
                pending === "needs-redesign"
                  ? "What needs to change before this variant is approved?"
                  : pending === "removed"
                    ? "Why is this variant old / to be removed?"
                    : "Why is this variant rejected?"
              }
              className="w-full rounded-lg border border-white/15 bg-[#0a0c0f] p-3 text-sm text-white outline-none focus:border-white/40"
            />
            <div className="mt-2 flex items-center gap-2">
              <button
                onClick={confirmDecision}
                disabled={COMMENT_REQUIRED.has(pending) && !comment.trim()}
                className="rounded-lg bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Confirm {STATUS_LABEL[pending]}
              </button>
              <button
                onClick={() => {
                  setPending(null);
                  setComment("");
                }}
                className="rounded-lg border border-white/15 px-4 py-2 text-sm text-ink-300 hover:bg-white/5"
              >
                Cancel
              </button>
              {COMMENT_REQUIRED.has(pending) && !comment.trim() ? (
                <span className="text-[11px] text-ink-500">
                  A comment is required for this decision.
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Keyboard hint */}
        <div className="mt-6 text-[11px] text-ink-600">
          Keys: ← / → navigate · A approve · N needs redesign · O old/remove · R
          reject
        </div>

        {/* Flagged list — removed + needs-redesign + rejected, grouped by status */}
        {flaggedCount > 0 ? (
          <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
            <div className="mb-3 text-[11px] font-bold uppercase tracking-wider text-ink-300">
              Flagged ({flaggedCount})
            </div>
            <div className="space-y-4">
              {FLAGGED_STATUSES.map((s) =>
                flaggedByStatus[s].length > 0 ? (
                  <div key={s}>
                    <div
                      className={`mb-2 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${STATUS_TONE[s]}`}
                    >
                      {STATUS_LABEL[s]} ({flaggedByStatus[s].length})
                    </div>
                    <ul className="space-y-2">
                      {flaggedByStatus[s].map(({ v, o }) => (
                        <li
                          key={v.id}
                          className="flex flex-wrap items-baseline gap-2 text-xs"
                        >
                          <button
                            onClick={() =>
                              setIndex(
                                reviewVariants.findIndex((x) => x.id === v.id),
                              )
                            }
                            className="font-semibold text-ink-100 underline-offset-2 hover:underline"
                          >
                            {v.label}
                          </button>
                          <span className="text-ink-500">{v.category}</span>
                          {o.comment ?? o.rejectionNote ? (
                            <span className="text-ink-400">
                              — {o.comment ?? o.rejectionNote}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
            </div>
          </div>
        ) : null}
          </>
        )}
      </main>
    </div>
  );
}

// The "Open Items" tab — the four still-open variants, each rendered inside its
// REAL surrounding UI (drawer / board / feed / video overlay) so the reviewer
// sees where it lives, with a "Where it appears" panel + the original flag note.
function OpenItemsView({ mounted }: { mounted: boolean }) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-amber-400/25 bg-amber-400/[0.05] p-4 text-sm leading-relaxed text-amber-100/90">
        The four review items still open for redesign, each shown in its{" "}
        <span className="font-semibold text-amber-200">
          real surrounding UI
        </span>{" "}
        so you can see exactly where it lives and what it should look like.
        Approve or re-flag them from the Variants tab.
      </div>
      {openReviewItems.map((item) => {
        const base = reviewCardBaseSpecById[item.id];
        if (!base) return null;
        return (
          <section
            key={item.id}
            className="rounded-2xl border border-white/10 bg-[#12151a] p-4"
          >
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="shrink-0 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                {base.category}
              </span>
              <h2 className="text-lg font-bold">{base.label}</h2>
              <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                needs redesign
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
              {/* In-context stage — the component in its real surround. Anchor
                  clicks are neutralized so a stray click can't leave the tool. */}
              <div
                onClickCapture={(e) => {
                  const a = (e.target as HTMLElement).closest("a[href]");
                  if (a) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                }}
                className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0a0c0f] p-4"
              >
                {mounted ? (
                  item.render()
                ) : (
                  <div className="flex h-40 items-center justify-center text-sm text-ink-500">
                    Loading…
                  </div>
                )}
              </div>
              {/* Where it appears + the original flag note. */}
              <aside className="space-y-3">
                <div className="rounded-xl border border-sky-400/25 bg-sky-400/[0.06] p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                    <span aria-hidden>📍</span> Where it appears
                  </div>
                  <p className="text-xs leading-relaxed text-ink-200">
                    {base.context}
                  </p>
                  <p className="mt-2 border-t border-white/10 pt-2 text-[11px] italic leading-relaxed text-sky-200/70">
                    In this preview: {item.contextNote}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.05] p-3">
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    Flagged
                  </div>
                  <p className="text-xs leading-relaxed text-amber-100/80">
                    “{item.flagNote}”
                  </p>
                </div>
              </aside>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function SpecRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid grid-cols-[70px_1fr] gap-2">
      <dt className="text-ink-500">{k}</dt>
      <dd className="text-ink-200">{v}</dd>
    </div>
  );
}

// Wrap the whole tool in the reward-FX bus so approved cards behave exactly as
// they do in production (heart→diamond flight). Optional — every card is
// null-safe without it — but included for fidelity.
export default function CueCardReviewApp() {
  return (
    <DiamondRewardsProvider>
      <CueCardReviewClient />
      {/* Stand-in nav diamond counter (bottom-left) so the reward's flown
          diamond + "retail user +1" have a real on-screen target here, exactly
          as the left-nav PTS counter does in the app shell. */}
      <PreviewPtsCounter />
    </DiamondRewardsProvider>
  );
}
