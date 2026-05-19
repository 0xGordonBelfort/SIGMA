"use client";

// LaunchpadPageLayout — top-level client component for the
// /launchpad page. PURE CREATION + DISCOVERY surface; /dex is the
// trading surface.
//
//   • The middle column opens with the Fair Launch create form
//     (collapsible — once a user has launched, the collapsed
//     state lives in localStorage so the form doesn't dominate
//     the page forever).
//   • A "Sigma Presale" chip in the chrome opens the heavier
//     creation modal (3 SOL fee, 1000 SOL graduation). The two
//     creation surfaces sit next to each other in the chrome so
//     users see both paths from the same entry point.
//   • Below the create form, the cue-card grid is a UNIFIED
//     pump.fun-style stream of recently-launched tokens —
//     fair launches AND active presales mixed together, sorted
//     newest-first. The grid no longer has the Fair Launches ↔
//     Sigma Presales tab toggle that earlier slices shipped;
//     trading-surface filters live on /dex, this page is purely
//     "look what just launched + start one yourself."
//   • The right rail registered via the override context shows:
//       - DEFAULT (no card pinned) — How-it-works onboarding
//         + Fair Launch vs Sigma Presale comparison plate.
//       - DETAIL (a launch pinned) — Selected launch detail
//         with chart (or curve fill bar) + the matching trade
//         interface (swap for live, contribute for presale).

import { useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  Check,
  ChevronDown,
  Coins,
  Flame,
  Globe2,
  LayoutGrid,
  Loader2,
  Rocket,
  Rows,
  Search,
  Send,
  Twitter,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import {
  CreateSigmaPresaleModal,
  type SigmaPresaleSubmitPayload,
} from "./CreateSigmaPresaleModal";
import {
  FairLaunchCreateForm,
  type FairLaunchSubmitPayload,
} from "./FairLaunchCreateForm";
import { FeaturedLaunchScroller } from "./FeaturedLaunchScroller";
import { LaunchTokenCard } from "./LaunchTokenCard";
import { PresaleCueCard } from "./PresaleCueCard";
import { TrendingLaunchHero } from "./TrendingLaunchHero";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchpadPageLayoutProps {
  fairLaunches: FakeSigmaLaunch[];
  presales: FakeSigmaLaunch[];
}

export function LaunchpadPageLayout({
  fairLaunches,
  presales,
}: LaunchpadPageLayoutProps) {
  // Default selection — first presale (the high-energy surface and
  // the more pump.fun-style focal point users will recognize). Fair
  // launch first card as fallback when no presales are active.
  const [selectedMint, setSelectedMint] = useState<string | null>(
    presales[0]?.mint ?? fairLaunches[0]?.mint ?? null
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  // Create-form collapsed state, persisted so a returning user
  // doesn't have to re-collapse the (large) form on every page load.
  const [createCollapsed, setCreateCollapsed] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("launchpad-create-collapsed");
    if (saved === "1") setCreateCollapsed(true);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      "launchpad-create-collapsed",
      createCollapsed ? "1" : "0"
    );
  }, [createCollapsed]);
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");

  const allLaunches = useMemo(
    () => [...fairLaunches, ...presales],
    [fairLaunches, presales]
  );
  const selectedLaunch =
    allLaunches.find((l) => l.mint === selectedMint) ?? null;

  // Unified launch stream — presales + fair launches mixed together,
  // sorted newest-first. Pump.fun's home page does the same: you
  // see new tokens land in real-time regardless of which curve type
  // they're on, and that creates the "casino floor" energy the
  // creation surface is supposed to broadcast.
  //
  // We don't tab/separate by kind here — the PresaleCueCard vs
  // LaunchTokenCard already visually disambiguates the row at the
  // tile level. Trading-surface filters (volume, gainers, etc.)
  // live on /dex.
  const allLaunchesSorted = useMemo(
    () =>
      [...presales, ...fairLaunches].sort(
        (a, b) =>
          new Date(b.launchedAt).getTime() -
          new Date(a.launchedAt).getTime()
      ),
    [fairLaunches, presales]
  );

  // Featured strip — top 7 live fair launches by market cap. Mirrors
  // Pump.fun's "Charity coins" row that surfaces high-prominence
  // tokens above the trending hero. We curate by market cap since
  // we don't have an editorial "featured" flag yet; once that lands
  // it slots in here.
  const featuredTokens = useMemo(
    () =>
      [...fairLaunches]
        .sort((a, b) => b.marketCapUsd - a.marketCapUsd)
        .slice(0, 7),
    [fairLaunches]
  );

  // Trending hero — top 5 by 24h volume across both kinds. Presales
  // sort to the bottom naturally because they have 0 volume; if
  // there are fewer than 5 live tokens we top up with presales so
  // the hero strip never looks half-empty in dev.
  const trendingHero = useMemo(() => {
    const byVolume = [...fairLaunches].sort(
      (a, b) => b.volumeUsd24h - a.volumeUsd24h
    );
    const live = byVolume.slice(0, 5);
    if (live.length >= 5) return live;
    return [...live, ...presales.slice(0, 5 - live.length)];
  }, [fairLaunches, presales]);

  const filteredLaunches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allLaunchesSorted;
    return allLaunchesSorted.filter(
      (l) =>
        l.ticker.toLowerCase().includes(q) ||
        l.name.toLowerCase().includes(q) ||
        l.mint.toLowerCase().includes(q)
    );
  }, [allLaunchesSorted, searchQuery]);

  // Right rail override — same pattern as Predictions/DEX.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        <LaunchpadRightRail
          selectedLaunch={selectedLaunch}
          onClearSelection={() => setSelectedMint(null)}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedLaunch]);

  // Sigma Presale modal state — opened from the chrome's
  // "Sigma Presale" chip + closed by the modal itself on
  // success/cancel.
  const [presaleModalOpen, setPresaleModalOpen] = useState(false);

  function handleCreateSubmit(payload: FairLaunchSubmitPayload) {
    // The form drives the full pipeline; this callback fires after
    // a successful on-chain create. Parent-side: nothing to do
    // immediately (the indexer will materialize the row), but we
    // log so devs see the round trip during testing.
    // eslint-disable-next-line no-console
    console.info("[Launchpad] Fair Launch confirmed:", payload);
  }

  function handlePresaleSubmit(payload: SigmaPresaleSubmitPayload) {
    // eslint-disable-next-line no-console
    console.info("[Launchpad] Sigma Presale confirmed:", payload);
  }

  return (
    <>
      <PageChrome
        cardLayout={cardLayout}
        onLayoutChange={setCardLayout}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        createCollapsed={createCollapsed}
        onToggleCreate={() => setCreateCollapsed((c) => !c)}
        onOpenPresale={() => setPresaleModalOpen(true)}
      />

      {/* DISCOVERY HEROES — Pump.fun's home-page rhythm: a small
          numbered "Charity coins" strip on top, then a row of 5
          large image-forward "Trending now" hero cards. Both
          surfaces hide automatically when there are no launches.
          They sit ABOVE the creation form so first-time visitors
          see "what just got launched" before the create CTA — same
          casino-floor energy Pump.fun broadcasts. */}
      {featuredTokens.length > 0 && (
        <div className="pt-3">
          <FeaturedLaunchScroller
            tokens={featuredTokens}
            selectedMint={selectedMint}
            onSelect={(mint) => setSelectedMint(mint)}
            title="Featured launches"
          />
        </div>
      )}
      {trendingHero.length > 0 && (
        <div className="pt-3">
          <TrendingLaunchHero
            tokens={trendingHero}
            selectedMint={selectedMint}
            onSelect={(mint) => setSelectedMint(mint)}
            title="Trending now"
          />
        </div>
      )}

      {/* CREATE FORM — collapsible. Always mounted (so users can
          re-expand without losing state) but visually collapsed
          via max-height + opacity transitions. */}
      <section
        className={cn(
          "pt-3 transition-all duration-300 overflow-hidden",
          createCollapsed
            ? "max-h-0 opacity-0 pointer-events-none -mb-3"
            : "max-h-[1400px] opacity-100"
        )}
        aria-hidden={createCollapsed}
      >
        <FairLaunchCreateForm onSubmit={handleCreateSubmit} />
      </section>

      {/* CUE CARD GRID — unified stream of recently-launched tokens
          (both fair launches and active presales, sorted newest-
          first). The card component itself disambiguates the kind
          visually: PresaleCueCard renders a curve-fill bar +
          "Presale" pill; LaunchTokenCard renders a sparkline + 24h
          chip. */}
      <section className="pt-4">
        <header className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-extrabold text-white">
            {searchQuery ? "Search results" : "Recently launched"}
          </h2>
          <span className="text-[10px] text-ink-400 tabular-nums">
            {filteredLaunches.length}{" "}
            {filteredLaunches.length === 1 ? "launch" : "launches"}
          </span>
        </header>
      <div
        className={cn(
          cardLayout === "grid" ? "grid grid-cols-2 gap-3" : "space-y-3"
        )}
      >
        {filteredLaunches.length === 0 ? (
          <div
            className={cn(
              cardLayout === "grid" && "col-span-2",
              "py-12 text-center text-sm text-ink-400"
            )}
          >
            {searchQuery
              ? `No launches match "${searchQuery}".`
              : "No launches yet. Be the first."}
          </div>
        ) : (
          filteredLaunches.map((l) => {
            const selected = l.mint === selectedMint;
            return (
              <button
                key={l.mint}
                type="button"
                onClick={() => setSelectedMint(l.mint)}
                className={cn(
                  "w-full block rounded-2xl overflow-hidden transition-all duration-200",
                  cardLayout === "grid" ? "h-[280px]" : "h-[440px]",
                  "active:scale-[0.99]",
                  selected
                    ? "border border-green-400/55 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(74,222,128,0.32)]"
                    : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                {l.kind === "max" ? (
                  <PresaleCueCard
                    launch={l}
                    pinned={selected}
                    compact={cardLayout === "grid"}
                  />
                ) : (
                  <LaunchTokenCard
                    token={l}
                    pinned={selected}
                    compact={cardLayout === "grid"}
                  />
                )}
              </button>
            );
          })
        )}
      </div>
      </section>

      {/* Sigma Presale creation modal — separate UI surface (vs
          the inline Fair Launch form) because the action is
          "heavier" (3 SOL non-refundable fee, irreversible curve).
          Modal state lives here so the chrome chip + the modal
          stay in sync. */}
      <CreateSigmaPresaleModal
        open={presaleModalOpen}
        onClose={() => setPresaleModalOpen(false)}
        onSubmit={handlePresaleSubmit}
      />
    </>
  );
}

/* ── Page chrome (header + creation chips + search) ───────── */

function PageChrome({
  cardLayout,
  onLayoutChange,
  searchQuery,
  onSearchChange,
  createCollapsed,
  onToggleCreate,
  onOpenPresale,
}: {
  cardLayout: "grid" | "banner";
  onLayoutChange: (layout: "grid" | "banner") => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  createCollapsed: boolean;
  onToggleCreate: () => void;
  /** Opens the Sigma Presale creation modal. */
  onOpenPresale: () => void;
}) {
  const nextLayout = cardLayout === "grid" ? "banner" : "grid";
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2">
        <div className="min-w-0">
          <h1 className="text-[15px] font-extrabold text-white tracking-tight">
            Sigma Launchpad
          </h1>
          <p className="text-[10px] text-ink-400 leading-tight">
            Launch a token · trade lives on{" "}
            <span className="text-white/85 font-semibold">/dex</span>
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {/* Fair Launch chip — toggles the inline creation form
              open/closed. ChevronDown rotates 180° when the form
              is hidden so the chip reads as "expand to launch". */}
          <button
            type="button"
            onClick={onToggleCreate}
            aria-label={
              createCollapsed ? "Show Fair Launch form" : "Hide Fair Launch form"
            }
            title={
              createCollapsed ? "Show Fair Launch form" : "Hide Fair Launch form"
            }
            className={cn(
              "h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-[10px] uppercase font-extrabold tracking-wider transition-all duration-150",
              createCollapsed
                ? "bg-green-500/15 border border-green-400/45 text-green-200 hover:bg-green-500/25"
                : "bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white"
            )}
          >
            <Rocket size={12} />
            {createCollapsed ? "Fair Launch" : "Hide"}
            <ChevronDown
              size={11}
              className={cn(
                "transition-transform duration-200",
                createCollapsed && "-rotate-180"
              )}
            />
          </button>
          {/* Sigma Presale chip — opens the heavier modal flow.
              Same chip shape as the fair-launch button so the
              pair reads as one paired creation set. */}
          <button
            type="button"
            onClick={onOpenPresale}
            aria-label="Start a Sigma Presale"
            title="Sigma Presale (3 SOL fee, 1000 SOL graduation)"
            className="h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-[10px] uppercase font-extrabold tracking-wider transition-all duration-150 bg-green-500/15 border border-green-400/55 text-green-200 hover:bg-green-500/25 hover:border-green-400/80"
            style={{ textShadow: "0 0 6px rgba(74,222,128,0.45)" }}
          >
            <Flame size={12} />
            Sigma Presale
          </button>
          <button
            type="button"
            onClick={() => onLayoutChange(nextLayout)}
            aria-label={
              cardLayout === "grid"
                ? "Switch to banner layout"
                : "Switch to grid layout"
            }
            title={
              cardLayout === "grid"
                ? "Switch to banner layout"
                : "Switch to grid layout"
            }
            className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            {cardLayout === "grid" ? (
              <Rows size={14} />
            ) : (
              <LayoutGrid size={14} />
            )}
          </button>
        </div>
      </div>
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search launches..."
          className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          aria-label="Search launches"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="shrink-0 text-ink-500 hover:text-white transition"
          >
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

/* ── Right rail — DEFAULT mode + DETAIL mode ─────────────────── */

function LaunchpadRightRail({
  selectedLaunch,
  onClearSelection,
}: {
  selectedLaunch: FakeSigmaLaunch | null;
  onClearSelection: () => void;
}) {
  if (selectedLaunch) {
    return (
      <div className="h-full flex flex-col gap-3">
        <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
          <PinnedLaunchSection
            launch={selectedLaunch}
            onClearSelection={onClearSelection}
          />
        </div>
        <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
          <ActionPanel launch={selectedLaunch} />
        </div>
        <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
          <HowItWorks />
        </div>
      </div>
    );
  }
  return (
    <div className="h-full flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        <DefaultLaunchpadContent />
      </div>
    </div>
  );
}

function PinnedLaunchSection({
  launch,
  onClearSelection,
}: {
  launch: FakeSigmaLaunch;
  onClearSelection: () => void;
}) {
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;
  return (
    <div className="p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              "inline-flex items-center justify-center h-10 w-10 rounded-xl border bg-black/55 backdrop-blur-md shrink-0 text-[22px]",
              isPresale
                ? "border-green-400/55"
                : up
                  ? "border-green-400/45"
                  : "border-rose-400/45"
            )}
            aria-hidden
          >
            {launch.emoji}
          </span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <h2 className="text-[15px] font-extrabold text-white truncate">
                {launch.name}
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
                ${launch.ticker}
              </span>
            </div>
            <p className="text-[10px] text-ink-400 leading-tight truncate">
              by @{launch.creator}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClearSelection}
          aria-label="Unpin"
          className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition shrink-0"
        >
          <X size={14} />
        </button>
      </div>

      {/* Two presentations of the financial summary. Presale → curve
          fill bar. Live → price + 24h chip. Same layout slot. */}
      {isPresale ? (
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <span
              className="text-[20px] font-extrabold tabular-nums text-green-300 leading-none"
              style={{ textShadow: "0 0 12px rgba(74,222,128,0.4)" }}
            >
              {(launch.raisedSol ?? 0).toFixed(0)} /{" "}
              {launch.graduationSol} SOL
            </span>
            <span className="text-[12px] font-extrabold text-green-300 tabular-nums">
              {(((launch.raisedSol ?? 0) / launch.graduationSol) * 100).toFixed(0)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-ink-800 overflow-hidden border border-ink-700">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(
                  100,
                  ((launch.raisedSol ?? 0) / launch.graduationSol) * 100
                )}%`,
                background:
                  "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
                boxShadow: "0 0 12px rgba(74,222,128,0.55)",
              }}
            />
          </div>
          <p className="text-[10px] text-ink-400">
            Curve graduates to LP at {launch.graduationSol} SOL. 10/21/69 split.
          </p>
        </div>
      ) : (
        <div className="flex items-end justify-between gap-3">
          <div>
            <div
              className={cn(
                "text-[26px] font-extrabold tabular-nums leading-none",
                up ? "text-green-300" : "text-rose-300"
              )}
              style={{
                textShadow: up
                  ? "0 0 16px rgba(74,222,128,0.45)"
                  : "0 0 16px rgba(251,113,133,0.45)",
              }}
            >
              {formatPrice(launch.priceUsd)}
            </div>
            <div className="mt-1 text-[10px] text-ink-400 tabular-nums">
              ${formatCompact(launch.marketCapUsd)} mcap
            </div>
          </div>
          <div
            className={cn(
              "text-[14px] font-extrabold tabular-nums px-2.5 py-1 rounded-full border",
              up
                ? "bg-green-500/15 border-green-400/45 text-green-200"
                : "bg-rose-500/15 border-rose-400/45 text-rose-200"
            )}
          >
            {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </div>
        </div>
      )}

      <p className="text-[11px] text-ink-300 leading-snug">{launch.tagline}</p>

      <div className="flex items-center justify-between gap-2 text-[10px]">
        <span className="inline-flex items-center gap-1 text-ink-300 tabular-nums">
          <Users size={11} />
          {formatCompact(launch.holders)} holders
        </span>
        <span className="text-ink-500">{formatRelativeShort(launch.launchedAt)}</span>
      </div>

      {launch.socials && (
        <div className="flex flex-wrap items-center gap-1.5">
          {launch.socials.twitter && (
            <SocialPill
              href={launch.socials.twitter}
              icon={<Twitter size={10} />}
              label="Twitter"
            />
          )}
          {launch.socials.telegram && (
            <SocialPill
              href={launch.socials.telegram}
              icon={<Send size={10} />}
              label="Telegram"
            />
          )}
          {launch.socials.website && (
            <SocialPill
              href={launch.socials.website}
              icon={<Globe2 size={10} />}
              label="Website"
            />
          )}
        </div>
      )}
    </div>
  );
}

function SocialPill({
  href,
  icon,
  label,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 px-2 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
    >
      {icon}
      {label}
    </a>
  );
}

/* ── ACTION PANEL — Contribute (presale) or Swap (live) ──────── */

function ActionPanel({ launch }: { launch: FakeSigmaLaunch }) {
  const sigma = useSigma();
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const [amount, setAmount] = useState("");
  const numeric = Number(amount);
  const valid = amount !== "" && Number.isFinite(numeric) && numeric > 0;

  // Same submit lifecycle as the DEX swap section — reusable shape:
  //   • submitting → spinner + disabled CTA
  //   • success    → green chip with the tx signature truncated
  //   • error      → red chip with the failure reason
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<{ signature: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setSuccess(null);
    setError(null);
  }, [launch.mint]);

  async function handleSubmit() {
    if (!valid) return;
    if (!sigma.configured) {
      setError(
        `Launchpad not configured in this environment. Set ${sigma.missingEnvKeys.join(
          ", "
        )} in .env, then restart.`
      );
      return;
    }
    if (!sigma.ready) {
      try {
        await sigma.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const mintPubkey = new PublicKey(launch.mint);
      // Presale "Contribute" and live "Buy" both call the same
      // on-chain `buy` ix — the program disambiguates internally
      // by inspecting `launch_type` on the Market account.
      const result = await sigma.buy(mintPubkey, numeric);
      setSuccess({ signature: result.signature });
      setAmount("");
    } catch (e) {
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Submit failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="p-3.5 space-y-2.5">
      <div className="flex items-center justify-between">
        <h3 className="text-[10px] uppercase font-extrabold tracking-wider text-white/85">
          {isPresale ? "Contribute SOL" : `Buy ${launch.ticker}`}
        </h3>
        {isPresale && (
          <span className="text-[9px] text-green-300 font-bold uppercase tracking-wider">
            Presale
          </span>
        )}
      </div>
      <div className="rounded-xl bg-ink-950 border border-ink-700 p-2.5 flex items-center justify-between gap-2 focus-within:border-green-400/55 transition-colors">
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0.0"
          className="w-full bg-transparent text-[18px] font-extrabold tabular-nums text-white focus:outline-none placeholder:text-ink-600"
        />
        <span className="inline-flex items-center gap-1.5 shrink-0 px-2 h-7 rounded-full bg-ink-900 border border-white/10 text-[11px] font-bold text-white">
          <span className="text-[13px] leading-none">◎</span>
          SOL
        </span>
      </div>
      {/* Quick-pick chips for presale contributions — pump.fun has
          0.1 / 0.5 / 1 / 5 SOL presets. Helps users move fast. */}
      <div className="flex items-center gap-1.5">
        {(isPresale ? [0.5, 1, 5, 10] : [0.1, 0.5, 1, 2]).map((amt) => (
          <button
            key={amt}
            type="button"
            onClick={() => setAmount(String(amt))}
            className="flex-1 h-7 rounded-md bg-white/5 border border-white/10 text-[10px] font-extrabold tabular-nums text-ink-200 hover:bg-white/10 hover:text-white hover:border-white/25 transition"
          >
            {amt}
          </button>
        ))}
      </div>
      {error && (
        <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-200 font-bold">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 text-[10px] text-green-200 font-bold space-y-0.5">
          <div className="inline-flex items-center gap-1.5">
            <Check size={11} />
            {isPresale ? "Contribution confirmed" : `Bought ${launch.ticker}`}
          </div>
          <div className="font-mono text-green-100/90 break-all">
            tx: {success.signature.slice(0, 24)}…
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={!valid || submitting || !sigma.configured}
        className={cn(
          "w-full h-10 rounded-xl text-[12px] font-extrabold uppercase tracking-wider transition-all duration-150 active:scale-[0.97] inline-flex items-center justify-center gap-1.5",
          submitting
            ? "bg-ink-800 text-ink-500 cursor-not-allowed"
            : !sigma.configured
              ? "bg-amber-500/15 border border-amber-400/55 text-amber-200 cursor-not-allowed"
              : !valid
                ? "bg-ink-800 text-ink-500 cursor-not-allowed"
                : !sigma.ready
                  ? "bg-blue-500 hover:bg-blue-400 text-white hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(59,130,246,0.55)]"
                  : "bg-green-500 hover:bg-green-400 text-black hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(74,222,128,0.55)]"
        )}
      >
        {submitting ? (
          <>
            <Loader2 size={12} className="animate-spin" />
            Sending tx…
          </>
        ) : !sigma.configured ? (
          "Launchpad not configured"
        ) : !sigma.ready ? (
          <>
            <Wallet size={12} />
            Connect Sigma wallet
          </>
        ) : isPresale ? (
          "Contribute"
        ) : (
          `Buy ${launch.ticker}`
        )}
      </button>
      <p className="text-[10px] text-ink-500 text-center leading-snug">
        {!sigma.configured
          ? `Missing env: ${sigma.missingEnvKeys.join(", ")}.`
          : "Signs through your Sigma wallet — the bonding-curve quote is applied at fill time, no separate confirmation."}
      </p>
    </div>
  );
}

/* ── DEFAULT MODE — How-it-works onboarding rail ─────────────── */

function DefaultLaunchpadContent() {
  return (
    <div className="p-4 space-y-4">
      <header className="space-y-1">
        <h2 className="text-[16px] font-extrabold text-white leading-tight">
          Launch on Sigma
        </h2>
        <p className="text-[11px] text-ink-400 leading-snug">
          Pick a launch type. Both ship on the same bonding-curve
          engine — the difference is who's playing.
        </p>
      </header>

      {/* Comparison row — Fair Launch vs Sigma Presale. Two small
          plates side-by-side at first glance, stacked on narrow
          rails. */}
      <div className="space-y-2">
        <ComparisonCard
          icon={<Coins size={14} className="text-green-300" />}
          title="Fair Launch"
          chips={["No creation fee", "2% trade fee", "Grad: ~$100K MC"]}
          blurb="Anyone can launch. Atomic first buy lets the creator lock in their allocation in the same tx."
        />
        <ComparisonCard
          icon={<Flame size={14} className="text-green-300" />}
          title="Sigma Presale"
          chips={["3 SOL creation fee", "1000 SOL graduation", "10 / 21 / 69 split"]}
          blurb="Project-grade raise. Curve fills at 1000 SOL → 10% platform, 21% creator, 69% locked LP."
        />
      </div>
      <HowItWorks />
    </div>
  );
}

function ComparisonCard({
  icon,
  title,
  chips,
  blurb,
}: {
  icon: React.ReactNode;
  title: string;
  chips: string[];
  blurb: string;
}) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/40 shrink-0">
          {icon}
        </span>
        <h3 className="text-[12px] font-extrabold text-white">{title}</h3>
      </div>
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <span
            key={c}
            className="px-1.5 py-0.5 rounded-md bg-white/5 border border-white/10 text-[9px] uppercase font-extrabold tracking-wider text-ink-200"
          >
            {c}
          </span>
        ))}
      </div>
      <p className="text-[11px] text-ink-300 leading-snug">{blurb}</p>
    </div>
  );
}

function HowItWorks() {
  return (
    <div className="p-3.5 space-y-2">
      <h3 className="text-[10px] uppercase font-extrabold tracking-wider text-white/85">
        How it works
      </h3>
      <ol className="space-y-1.5">
        {[
          {
            n: 1,
            t: "Fill out the launch form",
            d: "Graphic, ticker, description, socials. Mint is grinded to end in “sigma”.",
          },
          {
            n: 2,
            t: "Sign the create tx",
            d: "Wallet signs once. Optional atomic first buy locks in your allocation.",
          },
          {
            n: 3,
            t: "Curve trades on the DEX",
            d: "Cue card appears across /dex with live chart + swap interface.",
          },
          {
            n: 4,
            t: "Graduate to LP",
            d: "When the curve fills, liquidity locks automatically. No rug surface.",
          },
        ].map((step) => (
          <li key={step.n} className="flex items-start gap-2.5">
            <span
              className="h-5 w-5 shrink-0 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/45 text-green-200 text-[10px] font-extrabold tabular-nums"
              style={{ textShadow: "0 0 4px rgba(74,222,128,0.55)" }}
            >
              {step.n}
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-extrabold text-white leading-tight">
                {step.t}
              </div>
              <div className="text-[10px] text-ink-400 leading-snug">
                {step.d}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ── helpers ───────────────────────────────────────────────── */

function formatPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n < 0.0001) return `$${n.toExponential(2)}`;
  if (n < 0.01) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${formatCompact(n)}`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

function formatRelativeShort(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
