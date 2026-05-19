"use client";

// SharedLaunchRightRail — right-rail content for /launchpad's
// Live + Presale tabs. Two modes:
//
//   • DETAIL — when `selectedLaunch` is non-null, stack:
//       1. PinnedLaunchSection — emoji + name + ticker + price/
//          curve-fill, plus an Expand (Maximize2) button + Unpin.
//       2. LaunchMiniChart — sigma-green area chart fed by
//          useTokenChart. Click expands into LaunchDetailModal.
//       3. LaunchActionPanel — Contribute (presale) or Buy
//          (live) SOL input with quick picks + tx submit.
//       4. MarketChatNewsPanel — live chat + news toggle, fed
//          via launchToPredictionShape so each token gets a
//          deterministic chat thread keyed by mint.
//   • DEFAULT — when no launch is pinned, renders DefaultContent
//     (Fair Launch vs Sigma Presale comparison plate + HowItWorks).
//
// LaunchDetailModal opens from the Expand button + the mini-chart
// click. Same chrome the LaunchCreateModal + ExpandedMarketModal
// use (DesktopLiveRoomModal pattern). Shows a bigger chart +
// roomier action panel + chat in a centered modal frame.
//
// `context` is a subtle copy switch for the DEFAULT mode only —
// "launchpad" vs "presale" flips the headline so the rail reads
// as the active tab's own content. DETAIL is fully data-driven.

import { useState } from "react";
import {
  Coins,
  Flame,
  Globe2,
  Maximize2,
  Send,
  Twitter,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { MarketChatNewsPanel } from "@/components/prediction-markets/MarketChatNewsPanel";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { LaunchActionPanel } from "./LaunchActionPanel";
import { LaunchDetailModal } from "./LaunchDetailModal";
import { LaunchMiniChart } from "./LaunchMiniChart";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export type SharedLaunchRailContext = "launchpad" | "presale";

export interface SharedLaunchRightRailProps {
  selectedLaunch: FakeSigmaLaunch | null;
  onClearSelection: () => void;
  /** Drives the DEFAULT-mode headline copy. The DETAIL mode is
   *  identical across both pages. */
  context?: SharedLaunchRailContext;
}

export function SharedLaunchRightRail({
  selectedLaunch,
  onClearSelection,
  context = "launchpad",
}: SharedLaunchRightRailProps) {
  // Expand-modal state — owned here so the rail's Maximize2 button
  // can pop the LaunchDetailModal over the page chrome. Modal
  // shows a bigger version of everything (chart + action panel +
  // chat) in the canonical DesktopLiveRoomModal frame.
  const [detailOpen, setDetailOpen] = useState(false);

  if (selectedLaunch) {
    // Adapter — synthesize a LivePredictionCardData from the
    // selected launch so we can drop the prediction-markets'
    // MarketChatNewsPanel in unchanged. Each token gets its own
    // deterministic chat thread keyed by mint (the panel's seed
    // RNG hashes off id, which we set to the mint).
    const chatMarket = launchToPredictionShape(selectedLaunch);
    return (
      <>
        <div className="h-full flex flex-col gap-3">
          <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
            <PinnedLaunchSection
              launch={selectedLaunch}
              onClearSelection={onClearSelection}
              onExpand={() => setDetailOpen(true)}
            />
          </div>
          {/* MINI CHART — sits directly under the token header so
              users see price action immediately on selection,
              before they decide to expand or trade. Click to
              expand into the detail modal. Taller (~220px) so
              the chart reads as the rail's hero visual element,
              not a thumbnail. Same sigma-green treatment as the
              cue card sparklines. */}
          <div className="shrink-0">
            <LaunchMiniChart
              mint={selectedLaunch.mint}
              height={220}
              showTimeframeTabs
              onExpand={() => setDetailOpen(true)}
            />
          </div>
          <div className="shrink-0">
            <LaunchActionPanel launch={selectedLaunch} />
          </div>
          {/* SOCIAL PANEL — same MarketChatNewsPanel the
              predictions page uses, fed via the
              launchToPredictionShape adapter so each token has
              its own chat thread + engagement row. flex-1
              absorbs the remaining vertical space; with the
              chart added above this naturally shrinks the chat
              region (~90px less vertical), keeping the rail
              from getting too long. */}
          <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
            <MarketChatNewsPanel market={chatMarket} />
          </div>
        </div>
        {/* Detail modal — portaled via fixed positioning so it
            escapes the rail's narrow column and centers over the
            page. Same chrome the LaunchCreateModal +
            ExpandedMarketModal use. */}
        <LaunchDetailModal
          open={detailOpen}
          onClose={() => setDetailOpen(false)}
          launch={selectedLaunch}
        />
      </>
    );
  }
  return (
    <div className="h-full flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        <DefaultContent context={context} />
      </div>
    </div>
  );
}

/* ── PINNED — selected launch header ───────────────────────── */

function PinnedLaunchSection({
  launch,
  onClearSelection,
  onExpand,
}: {
  launch: FakeSigmaLaunch;
  onClearSelection: () => void;
  /** Opens the LaunchDetailModal. Rendered as a Maximize2 chip
   *  next to the Unpin button — same affordance shape the
   *  predictions right rail uses (just exposed top-level here
   *  rather than buried in an actions dropdown). */
  onExpand?: () => void;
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
        <div className="flex items-center gap-1 shrink-0">
          {/* Expand — opens the LaunchDetailModal with a bigger
              chart + action panel + chat. Same Maximize2 icon
              the predictions right rail uses for its expand
              affordance, just promoted to top-level here so it's
              one click away. */}
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              aria-label="Expand launch detail"
              title="Expand"
              className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
            >
              <Maximize2 size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Unpin"
            className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Financial summary block — mirrors the Pump.fun reference
          screenshot exactly. Live tokens: BIG market cap on the
          left with "MC" suffix; ATH on the right with a thin
          green progress bar visualizing current/ATH ratio.
          Presale: BIG raised SOL count on the left; target on
          the right with a blue progress bar. Meta row underneath:
          arrow + 24h percent + holders + age, all inline. */}
      {isPresale ? (
        <PresaleFinancialBlock launch={launch} />
      ) : (
        <LiveFinancialBlock launch={launch} up={up} />
      )}

      {launch.tagline && (
        <p className="text-[11px] text-ink-300 leading-snug">{launch.tagline}</p>
      )}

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

/* ── Financial blocks — mirror Pump.fun reference screenshot ── */

/** Live tokens: BIG market cap on the left + small "MC" suffix
 *  + an inline meta row (↑ 15.6% Today · ● 193 · Y 4mo). On the
 *  right: ATH chip + a thin green progress bar visualizing
 *  current/ATH ratio. Exact mirror of the Pump.fun mobile detail
 *  screen's header treatment. */
function LiveFinancialBlock({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  const ath = resolveAth(launch);
  // Progress bar = currentPrice / ath, clamped 0..100. Same ratio
  // as currentMcap / athMcap since circulating supply stays
  // constant across the interval.
  const athPct =
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-3">
        {/* LEFT — Big Market Cap + "MC" suffix */}
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span
              className="text-[26px] font-extrabold tabular-nums text-white leading-none"
              style={{
                textShadow: "0 0 14px rgba(74,222,128,0.35)",
              }}
            >
              ${formatCompact(launch.marketCapUsd)}
            </span>
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
              MC
            </span>
          </div>
          {/* Inline meta row — ↑ percent · holders · age. Mirrors
              the reference's "↑ 15.6% Today · ● 193 · Y 4mo"
              line exactly. */}
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] tabular-nums">
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-extrabold",
                up ? "text-green-300" : "text-rose-300"
              )}
              style={{
                textShadow: up
                  ? "0 0 5px rgba(74,222,128,0.55)"
                  : "0 0 5px rgba(251,113,133,0.55)",
              }}
            >
              {up ? "↑" : "↓"} {up ? "+" : ""}
              {launch.change24h.toFixed(1)}%
            </span>
            <span className="text-ink-500">Today</span>
            <span className="text-ink-600">·</span>
            <span className="inline-flex items-center gap-0.5 text-ink-300">
              <span className="inline-block h-1 w-1 rounded-full bg-ink-400" />
              {formatCompact(launch.holders)}
            </span>
            <span className="text-ink-600">·</span>
            <span className="text-ink-300">
              {formatRelativeShort(launch.launchedAt)}
            </span>
          </div>
        </div>
        {/* RIGHT — ATH chip + progress bar visualizing distance.
            The bar uses the same sigma-green gradient the chart's
            line uses, so the visual story (green dominates) reads
            consistently. */}
        <div className="shrink-0 text-right">
          <div className="flex items-baseline justify-end gap-1.5">
            <span className="text-[14px] font-extrabold tabular-nums text-white">
              ${formatCompact(athToMcap(launch, ath))}
            </span>
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
              ATH
            </span>
          </div>
          <div className="mt-1.5 w-[120px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${athPct}%`,
                background:
                  "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
                boxShadow: "0 0 8px rgba(74,222,128,0.55)",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Presales: BIG raised SOL on the left + small "/ target" suffix
 *  + meta row. Right side: graduation percent + thin blue progress
 *  bar (matches the cue card / Create button blue accent). */
function PresaleFinancialBlock({ launch }: { launch: FakeSigmaLaunch }) {
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span
              className="text-[26px] font-extrabold tabular-nums text-white leading-none"
              style={{ textShadow: "0 0 14px rgba(59,130,246,0.35)" }}
            >
              {raised.toFixed(0)}
            </span>
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-blue-300">
              SOL raised
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] tabular-nums">
            <span
              className="inline-flex items-center gap-0.5 font-extrabold text-blue-300"
              style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
            >
              Presale
            </span>
            <span className="text-ink-600">·</span>
            <span className="inline-flex items-center gap-0.5 text-ink-300">
              <span className="inline-block h-1 w-1 rounded-full bg-ink-400" />
              {formatCompact(launch.holders)}
            </span>
            <span className="text-ink-600">·</span>
            <span className="text-ink-300">
              {formatRelativeShort(launch.launchedAt)}
            </span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="flex items-baseline justify-end gap-1.5">
            <span className="text-[14px] font-extrabold tabular-nums text-white">
              {pct.toFixed(0)}%
            </span>
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
              of {target}
            </span>
          </div>
          <div className="mt-1.5 w-[120px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${pct}%`,
                background:
                  "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(59,130,246,0.55))",
                boxShadow: "0 0 8px rgba(59,130,246,0.55)",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Resolve all-time-high price. Same derivation LaunchCueCard
 *  uses: prefer explicit launch.athUsd; otherwise derive from
 *  priceUsd + change24h so the chip never renders blank. */
function resolveAth(launch: FakeSigmaLaunch): number {
  if (launch.athUsd && launch.athUsd > 0) return launch.athUsd;
  if (launch.priceUsd <= 0) return 0;
  if (launch.change24h >= 0) return launch.priceUsd * 1.05;
  const yesterday = launch.priceUsd / (1 + launch.change24h / 100);
  return Math.max(launch.priceUsd, yesterday * 1.15);
}

/** Convert an ATH PRICE to an approximate ATH MARKET CAP using
 *  the current market cap ÷ current price ratio (== circulating
 *  supply, assumed constant since ATH). Lets the header show
 *  "$X ATH" in market-cap terms — matches Pump.fun reference. */
function athToMcap(launch: FakeSigmaLaunch, ath: number): number {
  if (launch.priceUsd <= 0) return launch.marketCapUsd;
  return launch.marketCapUsd * (ath / launch.priceUsd);
}

/* ── DEFAULT MODE — onboarding content ────────────────────── */

function DefaultContent({ context }: { context: SharedLaunchRailContext }) {
  // Headline + subhead differ per context so each page's rail reads
  // as its own surface, not a generic "Launch on Sigma" pitch.
  // Comparison cards + HowItWorks stay identical — both pages want
  // users to know about both products.
  const headline =
    context === "presale" ? "About Sigma Presale" : "About Sigma Launchpad";
  const subhead =
    context === "presale"
      ? "Project-grade raises with locked LP at graduation. Fair launches live on /launchpad."
      : "Casual community fair launches. Project-grade raises live on /presale.";
  return (
    <div className="p-4 space-y-4">
      <header className="space-y-1">
        <h2 className="text-[16px] font-extrabold text-white leading-tight">
          {headline}
        </h2>
        <p className="text-[11px] text-ink-400 leading-snug">{subhead}</p>
      </header>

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
            d: "Wallet signs once. Fair launches support an optional atomic first buy.",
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
