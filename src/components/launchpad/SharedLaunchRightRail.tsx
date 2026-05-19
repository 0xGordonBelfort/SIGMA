"use client";

// SharedLaunchRightRail — right-rail content shared between
// /launchpad (fair launches) and /presale (Sigma Presales). Both
// surfaces show the same "selected token detail + action panel +
// how-it-works" rail when something is pinned, and the same
// onboarding plate when nothing is.
//
// Two modes:
//   • DETAIL — when `selectedLaunch` is non-null, renders
//     PinnedLaunchSection (emoji + name + price/curve-fill +
//     socials), ActionPanel (Contribute/Buy SOL input), and a
//     HowItWorks 4-step explainer.
//   • DEFAULT — when no launch is pinned, renders DefaultContent
//     (Fair Launch vs Sigma Presale comparison plate + HowItWorks).
//
// `context` is a subtle copy switch: when set to "presale" we tweak
// the DEFAULT-mode headline so it reads as the presale page's own
// content, not a generic launchpad pitch. The DETAIL mode is
// fully data-driven so it doesn't need a context-aware fork.
//
// Extracted from LaunchpadPageLayout when /presale became its own
// dedicated page. Both pages import this; no fork.

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  Check,
  Coins,
  Flame,
  Globe2,
  Loader2,
  Send,
  Twitter,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { MarketChatNewsPanel } from "@/components/prediction-markets/MarketChatNewsPanel";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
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
  if (selectedLaunch) {
    // Adapter — synthesize a LivePredictionCardData from the
    // selected launch so we can drop the prediction-markets'
    // MarketChatNewsPanel in unchanged. Each token gets its own
    // deterministic chat thread keyed by mint (the panel's seed
    // RNG hashes off id, which we set to the mint).
    const chatMarket = launchToPredictionShape(selectedLaunch);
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
        {/* SOCIAL PANEL — same MarketChatNewsPanel the predictions
            page uses, fed via the launchToPredictionShape adapter
            so each token has its own chat thread + engagement
            row. flex-1 absorbs the remaining vertical space the
            same way predictions' chat panel does. */}
        <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
          <MarketChatNewsPanel market={chatMarket} />
        </div>
      </div>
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
          fill bar. Live → price + 24h chip. */}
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
