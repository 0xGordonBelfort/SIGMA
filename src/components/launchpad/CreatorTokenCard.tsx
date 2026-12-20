"use client";

// CreatorTokenCard — the Pump.fun-style token card for the Creator
// Tokens / Sigma Creators main feed grid ONLY. Distinct from
// LaunchCueCard (the full-bleed overlay card still used when a token is
// quote-posted to the timeline) — that one is intentionally left
// unchanged.
//
// Pump.fun desktop card idiom: the token image is an INSET rounded
// square sitting on the card surface (it stands on its own but is
// clearly part of the card), with a sparkline blended into its lower
// edge. Below it, a clean left-aligned text block — NO chips/bubbles:
//   Name                                   (extrabold)
//   $TICKER                                 (dim)
//   $Market Cap  MC               +24h%     (bare text; Δ% colored)
//   ◦ by @creator • 2m ago                  (tiny avatar + dim text)
//   ◆ diamonds   ♥ hearts                   (bare text + small icons)
//   ▁▁▁▁ bonding curve ▁▁▁▁  42%            (thin flat bar)
//
// The interactive hover lift/border lives on the GRID WRAPPER (see
// LaunchpadPageLayout); this card adds a subtle image zoom on hover.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { Headphones, Heart, Star } from "lucide-react";
import { toFeeChain } from "@/lib/launchpad/fees";
import {
  bondingProgressPct,
  NATIVE_RAW_PER_UNIT,
} from "@/lib/launchpad/bondingProgress";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { cueHeartKey, saveCueHeart } from "@/lib/hearts/postCueHeart";
import { toast } from "@/lib/ui/toast";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { seedDiamonds, seedHearts } from "./EngagementCounters";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export function CreatorTokenCard({
  launch,
  footerCta,
  compact = false,
  dense = false,
}: {
  launch: FakeSigmaLaunch;
  /** Optional CTA appended at the bottom of the card body — used
   *  by the live Trading modal's Presale drawer to attach a blue
   *  "Contribute" button to each presale card. Renders flush with
   *  the card's bottom edge so the button reads as part of the
   *  card surface. */
  footerCta?: ReactNode;
  /** Tighter variant used inside small surfaces (the live Trading
   *  modal's Presale drawer). Shrinks the image's aspect to 4:3
   *  instead of 1:1, halves the padding/gap, so two cards fit
   *  side-by-side within the drawer's body height with a small
   *  cushion. Everything else stays identical. */
  compact?: boolean;
  /** Shrunk variant for the Sigma Terminal's Creator / Pre-Sale Q-card
   *  grid — same design, smaller type/padding/avatar/emoji so four
   *  cards fit across the terminal's middle column. Independent of
   *  `compact` (which keeps the drawer letterbox aspect). */
  dense?: boolean;
}) {
  const favorites = useLocalFavorites();
  const starred = favorites.has(launch.mint);
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;

  // Diamond + heart counts — the SAME seeds the live modal's counters
  // use, so a token's feed card and its trading modal agree (0 with the
  // viewer's demo switch off).
  const demo = useDemoMode();
  const diamonds = useMemo(
    () => seedDiamonds(launch.mint, demo),
    [launch.mint, demo]
  );
  const hearts = useMemo(() => seedHearts(launch.mint, demo), [launch.mint, demo]);

  // ── Heart → Diamond reward (shared bus; consistent with the Terminal
  //     rows). Tapping the heart likes the token AND mints a diamond: a heart
  //     floats up, the card's diamond chip explodes "+1", one diamond flies to
  //     the creator avatar, and one flies down to the footer PTS counter (which
  //     credits the top-nav + bottom-left balances). Rate-limited to once per
  //     hour per token (persisted) so the reward can't be farmed. ──
  const rewards = useDiamondRewards();
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartCount, setHeartCount] = useState(hearts);
  const [diamondCount, setDiamondCount] = useState(diamonds);
  // Bumped on each heart tap to replay the green "+1" pop over the diamond chip.
  const [rewardPulse, setRewardPulse] = useState(0);
  const HEART_COOLDOWN_MS = 60 * 60 * 1000;
  const heartKey = cueHeartKey(launch.mint);
  const [lastHeartAt, setLastHeartAt] = useState<number | null>(null);
  // Set once storage has refused this card's stamp: from then on the state
  // above is the only record of a tap, and the gate below goes by it.
  const stampOnlyInState = useRef(false);

  // Hydrate the persisted last-heart time on mount (filled heart if hearted
  // within the cooldown window).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t)) {
        setLastHeartAt(t);
        if (Date.now() - t < HEART_COOLDOWN_MS) setHearted(true);
      }
    } catch {
      /* localStorage unavailable — in-memory only */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heartKey]);

  const onHeartTap = (e: ReactMouseEvent) => {
    e.stopPropagation();
    // Rate limited: ignore taps inside the 1-hour window (no diamond farmed).
    // The gate is the stored stamp, read at the tap: a save's answer moves or
    // clears it there, whichever mount of this card is on screen by then, and
    // a mount that came after the tap has only what it read when it mounted.
    // The state is the gate when storage cannot be read or would not hold it.
    let last = lastHeartAt;
    if (!stampOnlyInState.current) {
      try {
        const raw = window.localStorage.getItem(heartKey);
        const stored = raw ? Number(raw) : NaN;
        last = Number.isFinite(stored) ? stored : null;
      } catch {
        /* localStorage unavailable: the state is the gate */
      }
    }
    if (last && Date.now() - last < HEART_COOLDOWN_MS) return;
    const t = Date.now();
    setLastHeartAt(t);
    try {
      window.localStorage.setItem(heartKey, String(t));
    } catch {
      /* not persisted: this mount goes by its state from here on */
      stampOnlyInState.current = true;
    }
    setHearted(true);
    setHeartCount((c) => c + 1);
    // Both sides earn a diamond on a like: the token/creator's bubble ticks up
    // AND the user's footer PTS counter is credited via the rewards bus.
    setDiamondCount((c) => c + 1);
    setRewardPulse((n) => n + 1);
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = creatorRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1 });
    // M2: the heart is written to the CueHeart ledger, by useCardEngagement's
    // rules (src/lib/hearts/postCueHeart.ts). A saved heart, and a signed-out
    // one, stand as tapped; the count stays this card's own (seed plus taps),
    // never the ledger's raw total. A heart the ledger did not take comes off
    // the numbers: inside the hour it stays lit and the stamp moves to the
    // server's window; any other failure clears both so the tap can be retried.
    // Its reward comes off the footer as well, so a tap that is retried is
    // never paid twice.
    void saveCueHeart(launch.mint).then((v) => {
      if (!v.undo) return;
      if (heartRect) rewards?.revokeBonus(1);
      setHeartCount((c) => Math.max(0, c - 1));
      setDiamondCount((c) => Math.max(0, c - 1));
      setHearted(v.hearted);
      setLastHeartAt(v.stampAt ?? null);
      if (v.message) toast(v.message);
    });
  };

  // Bonding-curve progress toward the $69K graduation (shared with the
  // page right rail via the exported helper so a token reads the same
  // everywhere).
  const bondingPct = useMemo(() => bondingCurvePct(launch), [launch]);

  // Sparkline blended into the image's lower edge (live/graduated only).
  const sparkline = useMemo(() => {
    if (isPresale) return null;
    const pts = launch.chartSeries;
    if (!pts || pts.length < 2) return null;
    const w = 100;
    const h = 28;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = Math.max(0.0001, max - min);
    const stepX = w / (pts.length - 1);
    const coords = pts.map((p, i) => {
      const x = i * stepX;
      const y = h - ((p - min) / range) * h;
      return [x, y] as const;
    });
    const line = coords
      .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
      .join(" ");
    return { line, area: `${line} L ${w} ${h} L 0 ${h} Z`, w, h };
  }, [isPresale, launch.chartSeries]);

  const creatorAvatar = launch.mockHost?.avatarUrl ?? launch.imageUrl ?? null;

  return (
    <article
      className={cn(
        "group flex h-full w-full flex-col",
        // Dense = the Sigma Terminal Q-card grid: render with NO surface so
        // the card blends seamlessly into the page background (Pump.fun
        // style); the grid wrapper fades a surface in on hover. Every other
        // usage (e.g. the live Presale drawer) keeps the solid card surface.
        dense ? "bg-transparent" : "bg-ink-800",
        // Medium compact: keep the full padding for breathing room
        // but shave the gap slightly so the card doesn't read as
        // identical to the default — splits the difference between
        // the page grid's full size and a true squeeze variant.
        compact ? "gap-2 p-2.5" : "gap-2.5 p-2.5"
      )}
    >
      {/* IMAGE — square at default sizing; 5:3 in compact (very
          slightly wider letterbox than 3:2) so the row leaves a
          small peek band at the bottom of the drawer body — the
          user-facing hint that more cards are below the fold. */}
      <div
        className={cn(
          "relative w-full shrink-0 overflow-hidden rounded-xl bg-ink-950 ring-1 ring-inset ring-white/5",
          compact ? "aspect-[5/3]" : "aspect-square"
        )}
      >
        {launch.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={launch.imageUrl}
            alt=""
            aria-hidden
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 flex items-center justify-center transition-transform duration-300 group-hover:scale-[1.04]"
            style={{
              background: isPresale
                ? "radial-gradient(circle at 50% 42%, rgba(74,222,128,0.20) 0%, rgba(0,0,0,0) 60%)"
                : "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.10) 0%, rgba(0,0,0,0) 60%)",
            }}
          >
            <span
              className="select-none leading-none"
              style={{ fontSize: dense ? 56 : 96, filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))" }}
            >
              {launch.emoji}
            </span>
          </div>
        )}

        {/* Hover media wash — a subtle bottom-up gradient that fades in on
            hover for a premium, tactile feel. Sits above the image but
            below the pills / star / sparkline. */}
        <div
          aria-hidden
          className="absolute inset-0 pointer-events-none opacity-0 transition-opacity duration-300 group-hover:opacity-100"
          style={{
            background:
              "linear-gradient(to top, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.14) 42%, rgba(0,0,0,0) 72%)",
          }}
        />

        {/* LIVE pill — opposite corner from the watchlist star: top-right on
            the dense Q-card grid (star takes top-left), top-left elsewhere. */}
        {launch.isLive && (
          <span
            className={cn(
              "absolute top-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-sm text-white text-[8px] font-extrabold tracking-wider",
              dense ? "right-1.5" : "left-1.5"
            )}
            style={{ boxShadow: "0 0 10px rgba(74, 222, 128, 0.4)" }}
          >
            {launch.liveMode === "audio" ? (
              <>
                <Headphones size={8} className="text-green-300" />
                LIVE VOICE
              </>
            ) : (
              <>
                <span
                  className="h-1 w-1 rounded-full bg-green-400 animate-pulse"
                  style={{ boxShadow: "0 0 6px rgba(74,222,128,1)" }}
                />
                LIVE
              </>
            )}
          </span>
        )}

        {/* Favorites star — top-right, revealed on hover (or persistent
            when starred) so the resting card stays clean. */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            favorites.toggle(launch.mint);
          }}
          aria-label={
            starred
              ? `Remove ${launch.ticker} from favorites`
              : `Add ${launch.ticker} to favorites`
          }
          title={starred ? "Unfavorite" : "Favorite"}
          className={cn(
            "absolute top-1.5 h-6 w-6 inline-flex items-center justify-center rounded-full backdrop-blur-md border transition",
            // Watchlist star sits TOP-LEFT on the dense Q-card grid (Pump.fun
            // idiom), top-right elsewhere. Revealed on hover; persistent once
            // starred.
            dense ? "left-1.5" : "right-1.5",
            starred
              ? "opacity-100 bg-yellow-500/20 border-yellow-400/55 text-yellow-300"
              // TOUCH: hover-reveal has no tap equivalent, so on a phone this
              // button was invisible but still hit-testable — a tap anywhere
              // near the card corner silently (un)favorited the token. Show it
              // outright below md; the md: pair restores the exact hover
              // behaviour on pointer devices.
              : "opacity-100 md:opacity-0 md:group-hover:opacity-100 bg-black/45 border-white/15 text-ink-100 hover:bg-black/65"
          )}
        >
          <Star size={11} fill={starred ? "currentColor" : "none"} strokeWidth={1.8} />
        </button>

        {/* Sparkline blended into the image's lower edge. */}
        {sparkline && (
          <>
            <div
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-12 pointer-events-none"
              style={{
                background:
                  "linear-gradient(0deg, rgba(9,9,11,0.85) 0%, rgba(0,0,0,0) 100%)",
              }}
            />
            <svg
              aria-hidden
              viewBox={`0 0 ${sparkline.w} ${sparkline.h}`}
              preserveAspectRatio="none"
              className="absolute inset-x-0 bottom-0 h-9 w-full pointer-events-none"
            >
              <defs>
                <linearGradient id={`ctc-spark-${launch.mint}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgb(74,222,128)" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="rgb(74,222,128)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={sparkline.area} fill={`url(#ctc-spark-${launch.mint})`} />
              <path
                d={sparkline.line}
                fill="none"
                stroke="rgb(74,222,128)"
                strokeWidth={1.4}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </>
        )}
      </div>

      {/* CONTENT — clean left-aligned text, no chips. */}
      <div className="flex flex-1 min-h-0 flex-col">
        {/* TOP ROW — name on the left, hearts + diamonds on the right,
            on the same eyeline (sized ~the name) with clean space between. */}
        <div className={cn("flex items-center justify-between", dense ? "gap-2" : "gap-3")}>
          <h3
            className={cn(
              "min-w-0 flex-1 truncate font-extrabold text-white leading-tight",
              dense ? "text-[13px]" : "text-[15px]"
            )}
          >
            {launch.name}
          </h3>
          <div
            className={cn(
              "shrink-0 flex items-center font-extrabold tabular-nums leading-none",
              dense ? "gap-2 text-[12px]" : "gap-3 text-[15px]"
            )}
          >
            <button
              type="button"
              ref={heartBtnRef}
              onClick={onHeartTap}
              aria-pressed={hearted}
              aria-label="Heart this token to earn a diamond"
              title={`${heartCount.toLocaleString()} hearts · tap to earn ${hearted ? "another " : "a "}diamond`}
              className={cn(
                "inline-flex items-center gap-1 transition-transform duration-150 active:scale-90",
                hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
              )}
            >
              <Heart
                size={dense ? 12 : 14}
                className={cn(
                  "shrink-0 transition-transform duration-150",
                  hearted && "scale-110"
                )}
                fill="currentColor"
                strokeWidth={0}
              />
              <span key={heartCount} className="sigma-count-pop">
                {formatCompact(heartCount)}
              </span>
            </button>
            <span
              ref={diamondChipRef}
              className="relative inline-flex items-center gap-1 text-green-300"
              title={`${diamondCount.toLocaleString()} diamonds`}
            >
              <DiamondGlyph size={dense ? 12 : 14} className="shrink-0" />
              <span key={diamondCount} className="sigma-count-pop">
                {formatCompact(diamondCount)}
              </span>
              {rewardPulse > 0 && (
                <span
                  key={`pulse-${rewardPulse}`}
                  aria-hidden
                  className="sigma-bond-reward pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 text-[11px] font-extrabold text-green-300"
                  style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
                >
                  +1
                </span>
              )}
            </span>
          </div>
        </div>
        <p
          className={cn(
            "truncate font-medium text-ink-400 leading-tight",
            dense ? "text-[11px]" : "text-[12px]"
          )}
        >
          ${launch.ticker}
        </p>

        {/* Market cap + 24h change — bigger now that the engagement
            metrics moved up; extra top margin gives them room to breathe. */}
        <div className={cn("flex items-baseline gap-1.5", dense ? "mt-2" : "mt-3")}>
          <span
            className={cn(
              "font-extrabold tabular-nums text-white leading-none",
              dense ? "text-[16px]" : "text-[20px]"
            )}
          >
            ${formatCompact(launch.marketCapUsd)}
          </span>
          <span
            className={cn(
              "font-bold uppercase tracking-wide text-ink-500",
              dense ? "text-[10px]" : "text-[11px]"
            )}
          >
            MC
          </span>
          <span
            className={cn(
              "ml-auto font-bold tabular-nums leading-none",
              dense ? "text-[13px]" : "text-[16px]",
              up ? "text-green-400" : "text-rose-400"
            )}
          >
            {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </span>
        </div>

        {/* Creator + age — bare text with a tiny avatar. */}
        <div
          className={cn(
            "flex items-center gap-1.5 min-w-0 text-ink-400",
            dense ? "mt-1 text-[10px]" : "mt-1.5 text-[11px]"
          )}
        >
          <span ref={creatorRef} className="inline-flex shrink-0">
            {creatorAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={creatorAvatar}
                alt=""
                aria-hidden
                loading="lazy"
                decoding="async"
                className={cn("rounded-md object-cover", dense ? "h-6 w-6" : "h-8 w-8")}
              />
            ) : (
              <span
                className={cn("rounded-md bg-ink-700", dense ? "h-6 w-6" : "h-8 w-8")}
                aria-hidden
              />
            )}
          </span>
          <span className="truncate">by @{launch.creator}</span>
          <span className="text-ink-600 shrink-0">•</span>
          <span className="shrink-0 tabular-nums">{formatAge(launch.launchedAt)}</span>
        </div>

        {/* Bonding curve — thin flat bar pinned to the bottom. An unmeasurable
            curve renders an EMPTY track and an em dash: a bar at some width is
            a claim about how far along the token is, and we do not have one. */}
        <div className={cn("mt-auto flex items-center gap-2", dense ? "pt-2" : "pt-2.5")}>
          <div className="h-1 flex-1 rounded-full bg-ink-700 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${bondingPct ?? 0}%`,
                background: isPresale
                  ? "linear-gradient(90deg, rgba(59,130,246,0.9), rgba(96,165,250,0.7))"
                  : "linear-gradient(90deg, rgba(34,197,94,0.9), rgba(134,239,172,0.7))",
              }}
            />
          </div>
          <span className="shrink-0 text-[10px] font-bold tabular-nums text-ink-500">
            {bondingPct == null ? "—" : bondingPct >= 100 ? "100%" : `${Math.round(bondingPct)}%`}
          </span>
        </div>
      </div>
      {/* Optional CTA — appended below the body, flush to the
          article's bottom edge via negative margins so the button
          spans the full width of the card surface rather than
          floating inside the padding box. Negative margins track
          whichever padding the variant applied above. */}
      {footerCta && (
        <div
          className={cn(
            "mt-auto",
            compact ? "-mx-2 -mb-2" : "-mx-2.5 -mb-2.5"
          )}
        >
          {footerCta}
        </div>
      )}
    </article>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

/** Bonding-curve progress (0-100) toward the $69K graduation. Presales
 *  use their real SOL raise; live/fair tokens use a deterministic seeded
 *  climb (the app models the bonding curve as a mock progress separate
 *  from market cap — same as the live modal's BondingCurveBar). Exported
 *  so the page right rail shows the SAME value for a given token. */
/**
 * Bonding-curve progress, 0-100 — or NULL when it cannot be measured.
 *
 * ⚠️ THIS RETURNED A HASH OF THE MINT ADDRESS FOR EVERY NON-PRESALE LAUNCH.
 * `seededBondingPct` is an FNV-1a hash mapped to 22-97%, written when this card
 * only ever rendered fixtures — its docstring still says "our fake dataset sits
 * past it". The card now takes real serializeForCard rows, so a live token
 * showed a confident filled bar and a percentage that had nothing to do with
 * its curve: a token 4% along rendered "67% bonded", and it never moved,
 * because the mint never changes.
 *
 * Null, never a plausible number. The bar hides rather than inventing one.
 */
export function bondingCurvePct(launch: FakeSigmaLaunch): number | null {
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  if (isPresale) {
    // A presale has a fixed target and a real raise; both are SOL, and the
    // presale mode is Solana-only.
    if (launch.raisedSol == null || !(launch.graduationSol > 0)) return null;
    return clampPct((launch.raisedSol / launch.graduationSol) * 100);
  }
  if (launch.phase === "graduated") return 100;
  // A live curve's progress is the raise against ITS OWN chain's graduation
  // point — 85 SOL on Solana, 4.2 ETH on Robinhood. raisedSol is whole native
  // coins here (fixtures and serializeForCard both), so scale it back to raw
  // and let the one chain-aware module do the comparison.
  const chain = toFeeChain(launch.chain);
  if (launch.raisedSol == null) return null;
  const perCoin = Number(NATIVE_RAW_PER_UNIT[chain]);
  const raisedRaw = BigInt(Math.round(launch.raisedSol * perCoin));
  return bondingProgressPct(chain, raisedRaw);
}

function clampPct(n: number): number {
  return Math.min(100, Math.max(0, n));
}

/** Deterministic mock bonding-curve % per seed (mint or market id) for
 *  live/fair tokens AND prediction markets — the real on-chain curve
 *  fills toward the $69K graduation; our fake dataset sits past it, so
 *  the feed/rail show a seeded climb for the Pump.fun look. Range
 *  ~22-97%. Shared by the Predictions surfaces so a market reads the
 *  same everywhere, exactly like a token. */
export function seededBondingPct(mint: string): number {
  let h = 2166136261;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 0xffffffff;
  return Math.round(22 + u * 75);
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

function formatAge(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return `${Math.floor(diffSec)}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
