"use client";

// PanelDashboardTab — the compact in-panel Creator Dashboard rendered
// inside the wallet popover (PortfolioPanel) when the user clicks the
// "Dashboard" button. Two real sections:
//   • "Your tokens"    — GET /api/wallet/creator-summary (the viewer's
//                        launched tokens: image, name/$TICKER, status,
//                        lifetime trade volume).
//   • "Your liquidity" — GET /api/portfolio/lp?owner=<wallet> (the
//                        viewer's REAL on-chain LP positions).
// Every row carries a "Share to timeline" action that POSTs
// /api/posts { quotedLaunchMint } — the same token Q-card quote posts
// use everywhere else (LP rows share their pool's launch mint, which
// IS the LP route's poolId).
//
// Fetching is LAZY: this component only mounts the first time the tab
// is opened (PortfolioPanel gates it on `visited.dashboard`), so a mere
// hover over the wallet view never fires a request. Once loaded, the
// data stays cached in state — PortfolioPanel keeps the tab mounted
// (display:none) when the user flips back to the wallet view, so
// re-opening the tab within the same panel session never refetches.
//
// NO fake data: each section renders a skeleton while loading, a
// readable inline error + Retry on failure, and an honest empty state
// when the arrays come back empty.

import { ArtImg } from "@/components/ui/ArtImg";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Loader2, Share2 } from "lucide-react";
import { useUsdDisplay } from "@/lib/launchpad/usdDisplay";

// ── Response shapes (frozen API contracts — no imports, the routes are
//    owned by another workstream and may not exist yet) ───────────────
interface CreatorToken {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  status: string;
  createdAt: string;
  tradeVolumeSol: number;
}

interface LpPosition {
  poolId: string; // launch mint of the pool — doubles as the share mint
  ticker: string;
  colorRgb: string; // "r,g,b" tint for the initial dot
  // null = /api/portfolio/lp could not reach the SOL/USD oracle. The position
  // is real; its dollar value is unknown and reads "—", never "$0.00".
  valueUsd: number | null;
  sharePct: number;
}

function fmtUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `$${n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Loose base58 Solana-pubkey shape check. Guards the LP read: the route
 *  does `new PublicKey(owner)` and 400s on anything else, and a caller
 *  could conceivably hand us a linked EXTERNAL wallet address — including
 *  an 0x… Ethereum one — which must never be queried as the LP owner. */
function isSolanaAddress(a: string | null | undefined): a is string {
  return !!a && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
}

/** Deterministic "r,g,b" tint from a string — same recipe the LP route
 *  uses, applied to token initials when a launch has no image. */
function tintFor(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${40 + ((h >>> 0) % 180)},${40 + ((h >>> 8) % 180)},${40 + ((h >>> 16) % 180)}`;
}

// Status → chip color, matching the Dashboard page's StatusBadge hues
// (presale purple / live amber / graduated green; anything else ink).
const STATUS_RGB: Record<string, string> = {
  PRESALE: "167,139,250",
  LIVE: "251,191,36",
  GRADUATED: "74,222,128",
};

function StatusChip({ status }: { status: string }) {
  const rgb = STATUS_RGB[status] ?? "148,163,184";
  return (
    <span
      className="shrink-0 rounded-md px-1.5 py-px text-[9px] font-bold uppercase"
      style={{ color: `rgb(${rgb})`, border: `1px solid rgba(${rgb},0.3)` }}
    >
      {status.toLowerCase()}
    </span>
  );
}

// ── Share-to-timeline (per row) ───────────────────────────────────────
// "pending" (spinner) while the POST is in flight, "Shared ✓" only once
// it actually succeeds, and a small inline Retry on failure. The check
// mark is deliberately NOT optimistic: the popover can unmount within
// ~160ms of a hover-out, and an optimistic tick would survive as a false
// "it posted" signal if the request then failed. The synchronous flip to
// "pending" still guards double-clicks — the button is replaced before a
// second click can land.
type ShareState = "pending" | "shared" | "error";

function ShareButton({
  state,
  onShare,
}: {
  state?: ShareState;
  onShare: () => void;
}) {
  if (state === "pending") {
    return (
      <span
        aria-label="Sharing…"
        className="grid h-6 w-6 shrink-0 place-items-center text-ink-500"
      >
        <Loader2 size={13} className="animate-spin" />
      </span>
    );
  }
  if (state === "shared") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-green-300">
        <Check size={11} strokeWidth={3} />
        Shared
      </span>
    );
  }
  if (state === "error") {
    return (
      <button
        type="button"
        onClick={onShare}
        className="shrink-0 text-[10px] font-bold text-red-400 hover:text-red-300 transition-colors"
      >
        Retry
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onShare}
      aria-label="Share to timeline"
      title="Share to timeline"
      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-400 hover:text-green-300 hover:bg-white/[0.06] transition-colors"
    >
      <Share2 size={13} />
    </button>
  );
}

// ── Section chrome ────────────────────────────────────────────────────
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
      {children}
    </div>
  );
}

function SkeletonRows({ n }: { n: number }) {
  return (
    <div aria-hidden className="space-y-2.5 py-1.5">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-ink-700/50" />
          <div className="flex-1 space-y-1.5">
            <div className="h-2.5 w-2/3 animate-pulse rounded bg-ink-700/50" />
            <div className="h-2 w-1/3 animate-pulse rounded bg-ink-700/40" />
          </div>
        </div>
      ))}
    </div>
  );
}

// Exported: PortfolioView reuses this exact failed-fetch banner so both
// money surfaces error identically instead of asserting empty data.
export function InlineError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-2.5 py-2">
      <span className="text-[11px] text-red-300">{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 text-[11px] font-bold text-white hover:text-green-300 transition-colors"
      >
        Retry
      </button>
    </div>
  );
}

// ── The tab ───────────────────────────────────────────────────────────
export function PanelDashboardTab({
  walletAddress,
}: {
  /** Viewer's EMBEDDED Sigma wallet (useSigmaWallet's address) — the
   *  signer DEX liquidity is actually added with. NOT the footer's
   *  "displayed" address, which prefers a linked external (possibly
   *  Ethereum) wallet and would make the LP read miss or 400. When null
   *  we fall back to creator-summary's viewerWallet before reading LPs. */
  walletAddress: string | null;
}) {
  // "solana" is a FACT here, not a default: TokenTrade.solLamports / DexSwap.solLamports are 'SOL delta (lamports)'
  // and neither table has a chain column (prisma/schema.prisma).
  // If an EVM leg is ever added to this surface, it needs its OWN rate.
  const usd = useUsdDisplay("solana");
  const [loading, setLoading] = useState(true);
  const [tokens, setTokens] = useState<CreatorToken[] | null>(null);
  const [tokensError, setTokensError] = useState(false);
  const [lps, setLps] = useState<LpPosition[] | null>(null);
  const [lpError, setLpError] = useState(false);
  const [shares, setShares] = useState<Record<string, ShareState>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setTokensError(false);
    setLpError(false);
    // 1) Created tokens (also yields viewerWallet as an LP-owner fallback).
    //    The prop is the EMBEDDED wallet (the SigmaWalletBridge signer that
    //    actually adds DEX liquidity); the shape guard keeps any future
    //    caller from routing an external / non-Solana address into the LP
    //    read (the route 400s on `new PublicKey`).
    let owner = isSolanaAddress(walletAddress) ? walletAddress : null;
    let summaryFailed = false;
    try {
      const res = await fetch("/api/wallet/creator-summary");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        viewerWallet: string | null;
        tokens: CreatorToken[];
      };
      setTokens(Array.isArray(data?.tokens) ? data.tokens : []);
      const viewerWallet =
        typeof data?.viewerWallet === "string" ? data.viewerWallet : null;
      if (!owner && isSolanaAddress(viewerWallet)) {
        owner = viewerWallet;
      }
    } catch {
      setTokens(null);
      setTokensError(true);
      summaryFailed = true;
    }
    // 2) LP positions — needs a wallet to read against. "No wallet exists"
    //    (summary succeeded, viewer genuinely has none) is an honest empty;
    //    "wallet unknown because the summary fetch failed" is an ERROR —
    //    asserting an empty portfolio there would be a lie.
    if (!owner) {
      if (summaryFailed) {
        setLps(null);
        setLpError(true);
      } else {
        setLps([]);
      }
    } else {
      try {
        const res = await fetch(
          `/api/portfolio/lp`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { lpPositions: LpPosition[] };
        setLps(Array.isArray(data?.lpPositions) ? data.lpPositions : []);
      } catch {
        setLps(null);
        setLpError(true);
      }
    }
    setLoading(false);
  }, [walletAddress]);

  useEffect(() => {
    void load();
  }, [load]);

  // Share a launch to the viewer's timeline as a token Q-card post.
  const share = useCallback(async (mint: string) => {
    // Synchronous "pending" flip = the double-click guard (button is
    // replaced before a second click); "shared" only on a real 2xx.
    setShares((s) => ({ ...s, [mint]: "pending" }));
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quotedLaunchMint: mint }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setShares((s) => ({ ...s, [mint]: "shared" }));
    } catch {
      setShares((s) => ({ ...s, [mint]: "error" }));
    }
  }, []);

  return (
    <div>
      {/* ── Your tokens ─────────────────────────────────────────────── */}
      <SectionLabel>Your tokens</SectionLabel>
      {loading && tokens == null && !tokensError ? (
        <SkeletonRows n={3} />
      ) : tokensError ? (
        <InlineError message="Couldn't load your tokens." onRetry={() => void load()} />
      ) : tokens && tokens.length === 0 ? (
        <div className="py-2 text-[11px] text-ink-500">
          You haven&apos;t launched a token yet.{" "}
          <Link
            href="/launchpad"
            className="font-bold text-green-300 hover:text-green-200 transition-colors"
          >
            Launch one →
          </Link>
        </div>
      ) : (
        <div className="mt-0.5 max-h-[176px] overflow-y-auto pr-0.5">
          {(tokens ?? []).map((t) => (
            <div key={t.mint} className="flex items-center gap-2 py-1.5">
              {t.imageUrl ? (
                <span className="block h-7 w-7 shrink-0 overflow-hidden rounded-avatar bg-[#1b1e1b]">
                  <ArtImg src={t.imageUrl} className="block h-full w-full object-cover" />
                </span>
              ) : (
                <span
                  aria-hidden
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-avatar text-[9px] font-bold text-white"
                  style={{ background: `rgb(${tintFor(t.mint)})` }}
                >
                  {t.ticker.slice(0, 3)}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] font-bold text-white">
                    {t.name}
                  </span>
                  <StatusChip status={t.status} />
                </div>
                <div className="truncate text-[10px] text-ink-500 tabular-nums">
                  ${t.ticker} · {usd.compact(t.tradeVolumeSol)} vol
                </div>
              </div>
              <ShareButton state={shares[t.mint]} onShare={() => void share(t.mint)} />
            </div>
          ))}
        </div>
      )}

      {/* ── Your liquidity ──────────────────────────────────────────── */}
      <div className="mt-3">
        <SectionLabel>Your liquidity</SectionLabel>
      </div>
      {loading && lps == null && !lpError ? (
        <SkeletonRows n={2} />
      ) : lpError ? (
        <InlineError
          message="Couldn't load your liquidity."
          onRetry={() => void load()}
        />
      ) : lps && lps.length === 0 ? (
        <div className="py-2 text-[11px] text-ink-500">
          No liquidity positions yet.
        </div>
      ) : (
        <div className="mt-0.5 max-h-[132px] overflow-y-auto pr-0.5">
          {(lps ?? []).map((p) => (
            <div key={p.poolId} className="flex items-center gap-2 py-1.5">
              <span
                aria-hidden
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white"
                style={{ background: `rgb(${p.colorRgb})` }}
              >
                {p.ticker.slice(0, 3)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-bold text-white">
                  ${p.ticker} pool
                </div>
                <div className="truncate text-[10px] text-ink-500 tabular-nums">
                  {fmtUsd(p.valueUsd)} ·{" "}
                  {p.sharePct.toLocaleString(undefined, {
                    maximumFractionDigits: 2,
                  })}
                  % of pool
                </div>
              </div>
              {/* LP rows share their pool's launch — poolId IS the mint. */}
              <ShareButton
                state={shares[p.poolId]}
                onShare={() => void share(p.poolId)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
