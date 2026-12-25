"use client";

// LaunchModalPresaleDrawer — the live Trading View modal's
// Presale & Predictions bottom sheet.
//
// Drop-in replacement for the live-room's PresalePanel when it's
// rendered inside the launchpad modal. Chrome mirrors the modal's
// other bottom drawers (MaxStageChatDrawer / SuperChatComposer):
//   • Anchored top: 54% of the modal frame, bottom: 0 — same
//     height the StageChat drawer occupies, so the three drawers
//     read as a coordinated set.
//   • Solid bg-black + rounded-t-3xl + border-t — same surface
//     family as StageChat.
//   • Slide-up entry via translate3d, GPU-promoted so the slide is
//     buttery against the playing video behind it.
// Tab toggle uses the green-pill-when-active style the modal's
// other tabs use (StageViewTab grammar). Two tabs only — Presale
// and Predictions.
// Tab bodies are the REAL cue cards from the main pages:
//   • Presale → <PumpMaxCard /> in a TikTok-style snap-scroll feed
//     (the canonical Pump.Max card, from components/pump-max).
//   • Predictions → <PredictionsTabContent />, exported from the
//     prediction-markets card module so the prediction feed in the
//     drawer is identical to the one the live room uses (and the
//     prediction-markets page renders the same card component
//     underneath).

import { useEffect, useMemo, useRef, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CreatorTokenCard } from "./CreatorTokenCard";
import { activePresales, type FakeSigmaLaunch } from "./fakeLaunches";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";
import { PredictionBuyForm } from "@/components/prediction-markets/PredictionBuyForm";
import { thesisMarketsEndpoint } from "@/components/thesis/useThesisMarkets";

type Tab = "thesis" | "presale";

const TAB_OPTIONS: Array<{ id: Tab; label: string }> = [
  { id: "thesis", label: "Thesis Markets" },
  { id: "presale", label: "Presale" },
];

export function LaunchModalPresaleDrawer({
  onClose,
  onSelectPresale,
  mint = null,
}: {
  /** The token whose thesis markets the drawer lists; null lists every
   *  open thesis market. */
  mint?: string | null;
  /** Drawer close — fires from the ✕ button OR ESC. The modal wires
   *  this to reset the swap-panel mode back to Trade so closing the
   *  drawer always returns the right column to its default. */
  onClose: () => void;
  /** Whole-card tap on a presale. The modal flips swapMode to
   *  "presale" + retargets the swap at the picked launch. Drawer
   *  stays open — the user closes it manually with the ✕. */
  onSelectPresale?: (launch: FakeSigmaLaunch) => void;
}) {
  const [tab, setTab] = useState<Tab>("thesis");
  const [query, setQuery] = useState("");
  const drawerRef = useRef<HTMLDivElement | null>(null);

  // Active in-drawer bet — when set, the drawer body transforms
  // into the bet view (PredictionBuyForm filling the drawer, full-
  // surface green/red tint) instead of the predictions grid. Null
  // returns to the grid.
  const [activeBet, setActiveBet] = useState<{
    market: LivePredictionCardData;
    outcomeId: string;
  } | null>(null);
  // Reset the bet view if the user navigates to a different tab
  // (so coming back to Predictions lands on the grid, not a stale
  // bet form).
  useEffect(() => {
    if (tab !== "thesis") setActiveBet(null);
  }, [tab]);

  // Markets prefetched at the DRAWER level (not at the Predictions-
  // tab level) so the fetch fires the instant the drawer mounts
  // regardless of which tab is active. PredictionsFeed reads from
  // here and shows a skeleton while loading — switching to the
  // Predictions tab feels instant.
  const [predictionMarkets, setPredictionMarkets] = useState<
    LivePredictionCardData[] | null
  >(null);
  const [predictionError, setPredictionError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // THIS token's thesis markets (founder 2026-10-24) — the same
        // reader every thesis surface uses, never the prediction feed.
        const res = await fetch(thesisMarketsEndpoint(mint ?? null), {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`Status ${res.status}`);
        const data = (await res.json()) as {
          ok?: boolean;
          markets?: LivePredictionCardData[];
        };
        if (cancelled) return;
        setPredictionMarkets(data.markets ?? []);
        setPredictionError(null);
      } catch (err) {
        if (cancelled) return;
        setPredictionError(err instanceof Error ? err.message : "Fetch failed");
        setPredictionMarkets([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mint]);

  // Entry flag — flipped one frame after mount so the slide-up
  // animation runs from closed → open. Without this the drawer
  // would mount already at its final position and the slide
  // wouldn't fire.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Esc-to-close — matches the rest of the modal's keyboard
  // affordances. Scoped to document because the drawer doesn't
  // own focus.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Active bet derivation — resolve the picked outcome row so the
  // body can swap in the bet view (contained inside the drawer
  // body, NOT taking over the whole drawer chrome).
  const activeBetOutcome = activeBet
    ? activeBet.market.outcomes.find((o) => o.id === activeBet.outcomeId) ??
      null
    : null;

  return (
    <div
      ref={drawerRef}
      role="dialog"
      aria-modal="true"
      aria-label="Presale and Predictions"
      className={cn(
        "fixed inset-x-0 bottom-0 z-[310] flex flex-col",
        "rounded-t-3xl border-t border-ink-600 shadow-2xl overflow-hidden",
        // Heavily transparent shell + backdrop-blur so the video /
        // voice grid behind the modal reads through the drawer's
        // empty gaps MUCH more strongly than the previous 75%
        // scrim. The header strip + every card below still carry
        // their own opaque fill, so the transparent layer here
        // only ever shows through gaps — content stays readable,
        // video peeks through the chrome.
        "bg-black/40 backdrop-blur-md"
      )}
      style={{
        // Matches MaxStageChatDrawer's launchpad-modal height
        // exactly so the three drawers share an eyeline.
        top: "54%",
        paddingBottom: "env(safe-area-inset-bottom)",
        transform: entered
          ? "translate3d(0, 0, 0)"
          : "translate3d(0, 100%, 0)",
        transition:
          "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
      }}
    >
      {/* Drag-handle hint — visual-only pill at the very top so the
          surface reads as a bottom-sheet. Matches the existing
          live-room drawer chrome. */}
      <div className="shrink-0 flex justify-center pt-2 pb-1">
        <span
          className="h-1 w-9 rounded-full bg-white/25"
          aria-hidden
        />
      </div>

      {/* Header — section dropdown + search + close X. Stays put
          even when the user enters a bet view; the bet UI mounts
          INSIDE the body, not over the whole drawer.
          Explicit `bg-black` keeps the header opaque even when the
          outer drawer shell goes semi-transparent — the spec says
          header / cards / dropdowns stay solid; only the empty
          gaps in the body fade through to the video. */}
      <div className="shrink-0 px-3 pt-1 pb-2 flex items-center gap-2 bg-ink-800">
        <DrawerSectionDropdown value={tab} onChange={setTab} />
        <label className="relative flex-1 min-w-0">
          <span className="sr-only">
            Search {tab === "presale" ? "presales" : "thesis markets"}
          </span>
          <Search
            size={13}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
            aria-hidden
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === "thesis"
                ? "Search thesis markets…"
                : "Search presales…"
            }
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="w-full h-8 pl-8 pr-7 rounded-full bg-ink-900 border border-ink-700 text-[12px] text-white placeholder:text-ink-400 focus:outline-none focus:border-white/35 transition"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 h-5 w-5 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-ink-800 transition"
            >
              <X size={11} />
            </button>
          )}
        </label>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close presale and predictions drawer"
          className="shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-white/10 transition"
        >
          <X size={18} />
        </button>
      </div>

      {/* Body — bet view when an outcome is picked, otherwise the
          per-tab snap-scroll feed. The bet view sits INSIDE the
          body (header stays put above it) and matches the
          standalone PredictionBetModal's visual design. */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {activeBet && activeBetOutcome ? (
          <DrawerBetView
            market={activeBet.market}
            outcome={activeBetOutcome}
            onBack={() => setActiveBet(null)}
          />
        ) : tab === "presale" ? (
          <PresaleFeed
            query={query}
            onSelect={(launch) => onSelectPresale?.(launch)}
          />
        ) : (
          <PredictionsFeed
            query={query}
            markets={predictionMarkets}
            error={predictionError}
            onBetIntent={(market, outcomeId) =>
              setActiveBet({ market, outcomeId })
            }
          />
        )}
      </div>
    </div>
  );
}

/** Bet view that takes over the Predictions feed area (NOT the
 *  whole drawer) when the user taps YES or NO on a card. Visual
 *  design is byte-for-byte the same recipe PredictionBetModal uses
 *  on the page-level YES/NO flow:
 *    • Same rounded-3xl bg-black card with theme border + ring + glow
 *    • Same px-6 pt-6 pb-4 gradient header
 *    • Same h3 size, same line-clamp-3 question subtitle
 *    • Same `<PredictionBuyForm />` (default = non-compact) so the
 *      big-glowing amount, slider, quick picks, and themed CTA all
 *      render at the modal's intended proportions
 *  Only differences vs the standalone modal: no fixed-inset
 *  backdrop (we live inside the drawer body), and the close button
 *  is a back chevron-X that returns to the predictions grid. The
 *  card scrolls inside the drawer body if its content exceeds the
 *  drawer's vertical space — same vertical-rhythm scroll the
 *  standalone modal allows on short screens. */
function DrawerBetView({
  market,
  outcome,
  onBack,
}: {
  market: LivePredictionCardData;
  outcome: LivePredictionCardData["outcomes"][number];
  onBack: () => void;
}) {
  const isYes = outcome.label.toLowerCase() === "yes";
  const pct = Math.round(Number(outcome.currentPrice) * 100);
  const tone = isYes
    ? {
        ring: "ring-emerald-500/15",
        border: "border-emerald-500/30",
        glow:
          "0 24px 70px -20px rgba(16,185,129,0.5), 0 0 0 1px rgba(16,185,129,0.08)",
        text: "text-emerald-300",
        headerBg:
          "bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent",
      }
    : {
        ring: "ring-red-500/15",
        border: "border-red-500/30",
        glow:
          "0 24px 70px -20px rgba(239,68,68,0.45), 0 0 0 1px rgba(239,68,68,0.08)",
        text: "text-red-300",
        headerBg:
          "bg-gradient-to-b from-red-500/10 via-red-500/5 to-transparent",
      };
  return (
    <div className="h-full overflow-y-auto px-3 pt-3 pb-4">
      <div
        className={cn(
          "rounded-3xl bg-ink-800 overflow-hidden",
          "border",
          tone.border,
          "ring-1",
          tone.ring
        )}
        style={{ boxShadow: tone.glow }}
      >
        {/* Header — same recipe as PredictionBetModal: gradient bg,
            big "Betting Yes at 28%" headline, question subtitle. */}
        <div className={cn("relative px-6 pt-6 pb-4", tone.headerBg)}>
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to predictions list"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300"
          >
            <X size={18} />
          </button>
          <h3 className="text-[17px] font-extrabold tracking-tight text-white pr-12">
            Betting <span className={tone.text}>{outcome.label}</span> at{" "}
            <span className={tone.text}>{pct}%</span>
          </h3>
          <p className="text-[12px] text-ink-300 leading-snug mt-1 line-clamp-3">
            {market.question}
          </p>
        </div>

        {/* Body — same px-6 pb-6 pt-3 wrapper around the form so
            the spacing matches the standalone modal byte-for-byte. */}
        <div className="px-6 pb-6 pt-3">
          <PredictionBuyForm
            marketId={market.id}
            outcome={{
              id: outcome.id,
              label: outcome.label,
              currentPrice: outcome.currentPrice,
            }}
            thesis={!!market.thesis}
            onSuccess={onBack}
          />
        </div>
      </div>
    </div>
  );
}

/** Two-column grid of Sigma Creator cue cards (`CreatorTokenCard`)
 *  driven by `activePresales()`. Vertical parallax-style snap-scroll
 *  by ROW: each `grid-cols-2 grid` row is one snap target, so a
 *  flick advances the feed by two cards at once and lands cleanly
 *  on the next pair.
 *
 *  Each card is wrapped in a <button> so the WHOLE card is the
 *  tap target — no footer Contribute button. Tapping fires
 *  `onSelect(launch)`; the parent flips the right-column swap
 *  into Presale mode and closes the drawer.
 *
 *  Cards use the `compact` variant (5:4 image + reduced gap) so
 *  two fit inside the drawer with a small cushion above and
 *  below each row pair. */
function PresaleFeed({
  query,
  onSelect,
}: {
  query: string;
  onSelect: (launch: FakeSigmaLaunch) => void;
}) {
  const demo = useDemoMode();
  const presales = useMemo(() => {
    // activePresales() is a fixture set — the viewer's demo switch only
    // ([] when it is off). Otherwise the picker is empty rather than
    // offering presales that don't exist.
    const all = activePresales(demo);
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (l) =>
        l.ticker.toLowerCase().includes(q) ||
        l.name.toLowerCase().includes(q) ||
        l.mint.toLowerCase().includes(q)
    );
  }, [query, demo]);
  // Pair launches into rows of 2 so each grid row is a single snap
  // target. A trailing odd presale gets its own row; the grid still
  // reserves the second column so cards never resize between rows.
  const rows: FakeSigmaLaunch[][] = [];
  for (let i = 0; i < presales.length; i += 2) {
    rows.push(presales.slice(i, i + 2));
  }
  if (rows.length === 0) {
    return (
      <FeedEmptyState
        message={
          query.trim()
            ? `No presales match "${query.trim()}".`
            : "No active presales yet."
        }
      />
    );
  }
  return (
    <div className="h-full overflow-y-auto snap-y snap-mandatory">
      {rows.map((row, rowIdx) => (
        // Each row is a FULL-viewport snap-page so snap-mandatory
        // lands one row exactly per scroll. The grid lives inside
        // the page with its own padding — keeps the snap math
        // simple (no parent gap / padding fighting the math).
        <div
          key={rowIdx}
          className="snap-start snap-always h-full px-3 pt-3"
        >
          <div className="grid grid-cols-2 gap-3">
            {row.map((launch) => (
              <button
                key={launch.mint}
                type="button"
                onClick={() => onSelect(launch)}
                aria-label={`Select presale ${launch.name}`}
                className="rounded-2xl overflow-hidden text-left transition-all duration-200 ease-out hover:-translate-y-1 hover:shadow-xl hover:shadow-black/40 focus:outline-none focus:-translate-y-1 focus:shadow-xl focus:shadow-black/40"
              >
                <CreatorTokenCard launch={launch} compact />
              </button>
            ))}
            {/* Reserve the second column when a row only has one
                card so the grid stays a clean two-up. */}
            {row.length === 1 && <div aria-hidden />}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Two-column grid of `LivePredictionCard` (compact + dense for the
 *  drawer's tighter rows). Markets are prefetched at the drawer
 *  level and passed in — `markets === null` renders the skeleton
 *  grid so the Predictions tab feels snappy on first open.
 *
 *  Cards aren't wrapped in an outer button — the LivePredictionCard
 *  has its own YES / NO outcome buttons that open the dedicated
 *  PredictionBetModal directly. A non-interactive div around each
 *  card supplies the hover-lift treatment without intercepting the
 *  card's internal clicks. */
function PredictionsFeed({
  query,
  markets,
  error,
  onBetIntent,
}: {
  query: string;
  markets: LivePredictionCardData[] | null;
  error: string | null;
  /** Tap on a YES/NO button inside a card. The drawer lifts this
   *  so it can swap its body into the bet view rather than letting
   *  the card open its internal PredictionBetModal. */
  onBetIntent: (
    market: LivePredictionCardData,
    outcomeId: string
  ) => void;
}) {
  const filtered = useMemo(() => {
    if (!markets) return null;
    const q = query.trim().toLowerCase();
    if (!q) return markets;
    return markets.filter((m) => m.question.toLowerCase().includes(q));
  }, [markets, query]);

  if (markets === null) {
    return <PredictionsSkeleton />;
  }

  if (filtered && filtered.length === 0) {
    return (
      <FeedEmptyState
        message={
          query.trim()
            ? `No markets match "${query.trim()}".`
            : error
              ? "Couldn't load markets. Reopen this drawer to try again."
              : "Suggested markets appear here once an admin approves them."
        }
      />
    );
  }

  // Pair markets into rows of 2, same scheme as PresaleFeed.
  const rows: LivePredictionCardData[][] = [];
  const list = filtered ?? markets;
  for (let i = 0; i < list.length; i += 2) {
    rows.push(list.slice(i, i + 2));
  }
  return (
    <div className="h-full overflow-y-auto snap-y snap-mandatory">
      {rows.map((row, rowIdx) => (
        <div
          key={rowIdx}
          className="snap-start snap-always h-full px-3 pt-3"
        >
          <div className="grid grid-cols-2 gap-3">
            {row.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl overflow-hidden transition-all duration-200 ease-out hover:-translate-y-1 hover:shadow-xl hover:shadow-black/40"
              >
                {/* onBetIntent intercepts YES/NO so the drawer
                    transforms in-place instead of opening the
                    card's internal PredictionBetModal. */}
                <LivePredictionCard
                  market={m}
                  compact
                  dense
                  onBetIntent={(outcomeId) => onBetIntent(m, outcomeId)}
                />
              </div>
            ))}
            {row.length === 1 && <div aria-hidden />}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Skeleton grid shown while the markets fetch is in flight.
 *  Same row geometry as the real PredictionsFeed so swapping in
 *  the actual cards doesn't shift the layout. Single row only —
 *  the feed shows one row at a time anyway via snap-mandatory, so
 *  there's no point pulsing more. */
function PredictionsSkeleton() {
  return (
    <div className="h-full overflow-hidden">
      <div className="h-full px-3 pt-3">
        <div className="grid grid-cols-2 gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div
      aria-hidden
      className="rounded-2xl overflow-hidden bg-ink-800 p-2 flex flex-col gap-1.5 animate-pulse"
    >
      <div className="w-full aspect-[5/3] rounded-xl bg-ink-800" />
      <div className="space-y-1.5">
        <div className="h-2.5 w-3/4 rounded bg-ink-800" />
        <div className="h-2 w-1/2 rounded bg-ink-800" />
      </div>
      <div className="flex items-center gap-1.5 mt-1">
        <div className="flex-1 h-7 rounded-lg bg-ink-800" />
        <div className="flex-1 h-7 rounded-lg bg-ink-800" />
      </div>
    </div>
  );
}

/** Centered empty / no-results banner shared by both feeds. */
function FeedEmptyState({ message }: { message: string }) {
  return (
    <div className="h-full flex items-center justify-center px-8">
      <p className="text-sm text-ink-300 text-center">{message}</p>
    </div>
  );
}

/** Section dropdown — opens a small menu with Creator Tokens /
 *  Presale / Predictions. The active label is shown on the trigger
 *  alongside a chevron, so users see what they're on at a glance.
 *  Same chrome grammar as the chart-type dropdown on the candles
 *  panel (rounded pill, ink-bordered, green-ringed active row). */
function DrawerSectionDropdown({
  value,
  onChange,
}: {
  value: Tab;
  onChange: (next: Tab) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const activeLabel =
    TAB_OPTIONS.find((o) => o.id === value)?.label ?? TAB_OPTIONS[0].label;
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Section — ${activeLabel}`}
        className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-transparent text-[12px] font-extrabold uppercase tracking-wider text-white hover:bg-white/5 transition"
      >
        {activeLabel}
        <ChevronDown
          className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Drawer section"
          className="absolute left-0 top-full mt-1 z-30 p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[160px]"
        >
          {TAB_OPTIONS.map((opt) => {
            const selected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-2.5 h-8 rounded-lg text-[11px] font-extrabold uppercase tracking-wider transition",
                  selected
                    ? "bg-green-500/20 text-green-200"
                    : "text-ink-300 hover:text-white hover:bg-ink-800"
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
