"use client";

// HeaderActionRow — the /token-trade-full social/action icon row ported for the
// TradeViewV2 token header. It replaces the old X + instagram social links and
// sits below the creator name + metrics. Left→right order:
//   Bell (Alerts) · Telegram · Website · X · Creator Rewards · Liquidity ·
//   Heart counter · Diamond counter
//
// The Heart + Diamond counters run on the app's REAL DiamondRewards reward-bus
// (provided by AppShell), so clicking the heart fires the genuine effect — heart
// float-up, diamond burst, and diamonds flying to the footer PTS counter — not a
// re-implementation. `HeaderGridIcon` + `fmtCompact` are copied verbatim from
// TokenTradingView (they are not exported there); `Popover`/`XLogo`/`DiamondGlyph`
// and `useDiamondRewards` are imported from the live app so the hover tooltips and
// animations are identical.

import React, { useEffect, useState } from "react";
import { Bell, Droplet, Globe, HandCoins, Heart, Send, Star } from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { Popover, XLogo } from "@/components/launchpad/TerminalTokenRow";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { AlertAnchor } from "@/components/alerts/AlertBellButton";
import { useTv2Launch } from "./tokenContext";
import { cn } from "@/lib/utils";

/* ── number formatting (verbatim from TokenTradingView) ─────────────────────── */
function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return Math.round(n).toString();
}

/* ── HeaderGridIcon (verbatim from TokenTradingView) ────────────────────────── */
//
// EXPORTED (additive, round 41). The Docking Station's semi-expanded
// Pre-Sale + Prediction views needed this exact icon primitive — same 32px
// ring-inset tile, same tone table, same `Popover` hover card — and copying
// it a THIRD time would have guaranteed the three drift apart. Nothing about
// the component or this file's own rendering changed; the keyword `export`
// is the whole diff. Consumers outside this module import it from here.
export function HeaderGridIcon({
  icon,
  label,
  desc,
  tone = "neutral",
  href,
  onClick,
  wide,
  count,
  className,
  plain,
}: {
  icon: React.ReactNode;
  label: string;
  desc?: string;
  tone?: "green" | "rose" | "yellow" | "blue" | "neutral";
  href?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  wide?: boolean;
  count?: string;
  className?: string;
  plain?: boolean;
}) {
  const toneCls = {
    green: "bg-green-500/15 ring-green-400/40 text-green-300",
    rose: "bg-rose-500/15 ring-rose-400/40 text-rose-300",
    yellow: "bg-amber-500/15 ring-amber-400/40 text-amber-300",
    blue: "bg-sky-500/15 ring-sky-400/40 text-sky-300",
    neutral:
      "bg-ink-800 ring-ink-700 text-ink-300 hover:text-white hover:ring-white/30",
  }[tone];
  const plainToneCls = {
    green: "text-green-300 hover:text-green-200",
    rose: "text-rose-300 hover:text-rose-200",
    yellow: "text-amber-300 hover:text-amber-200",
    blue: "text-sky-300 hover:text-sky-200",
    neutral: "text-ink-300 hover:text-white",
  }[tone];
  const cls = cn(
    "inline-flex h-8 items-center justify-center transition",
    plain
      ? cn("gap-1 px-1", plainToneCls)
      : cn(
          "rounded-lg ring-1 ring-inset",
          // ── THE METRIC TILE'S CUSHION (2026-08-06, founder) ───────────
          // Founder, on the dock's Predictions header: "remove the volume
          // symbol or add cushion inside the metric border." Measured on
          // that tile: a FIXED w-16 (64px) ring with ZERO horizontal
          // padding holding "$604.2K" — icon 14 + gap 4 + a ~46px string =
          // exactly 64, so scrollWidth === clientWidth === 64. It was not
          // overflowing; the glyphs were simply flush against the ring on
          // both sides, which is what reads as broken.
          //
          // The fix is padding + a MINIMUM width instead of a fixed one:
          // px-2 gives a real 8px cushion each side, and min-w-[64px] keeps
          // every short-value tile ("117d", "84%") on the same 64px module
          // it has today so the row's rhythm is unchanged. A long value now
          // grows its tile instead of touching the border.
          //
          // Blast radius is the DOCK ONLY, deliberately: this branch is the
          // NON-plain `wide` tile, and HeaderActionRow's own two `wide`
          // tiles (♥ / ◆) are both `plain`, so they take the branch above.
          // The only consumers of non-plain+wide in the repo are
          // DockSemiExpanded's metric tiles (Volume / Liquidity / Closes /
          // Pre-sale fill / Bonding curve) — every one of which had the
          // same squeeze waiting for a long enough number.
          wide ? "min-w-[64px] gap-1 px-2" : "w-8",
          toneCls
        )
  );
  const inner = (
    <>
      {icon}
      {wide && count != null && (
        <span
          className={cn(
            "tabular-nums",
            plain ? "text-[13px] font-black" : "text-[11px] font-extrabold"
          )}
        >
          {count}
        </span>
      )}
    </>
  );
  const pop = {
    green: { fg: "text-green-300", glow: "rgba(74,222,128,0.55)" },
    rose: { fg: "text-rose-300", glow: "rgba(248,113,113,0.55)" },
    yellow: { fg: "text-yellow-300", glow: "rgba(250,204,21,0.55)" },
    blue: { fg: "text-sky-300", glow: "rgba(56,189,248,0.55)" },
    neutral: { fg: "text-ink-200", glow: "rgba(255,255,255,0.22)" },
  }[tone];
  return (
    <span className={cn("group/feat relative inline-flex", className)}>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          className={cls}
        >
          {inner}
        </a>
      ) : (
        <button type="button" onClick={onClick} aria-label={label} className={cls}>
          {inner}
        </button>
      )}
      <span
        aria-hidden
        className="pointer-events-none absolute right-0 top-full z-40 h-3 w-52 group-hover/feat:pointer-events-auto"
      />
      {/* clampOnMount: these tiles sit in a row against a container edge
          (the dock's 494px column, the trading header's card), and a
          RESTING opacity-0 card that pokes past that edge makes the
          container grow a scrollbar before anyone hovers anything. See the
          prop's note on Popover for the measurement. */}
      <Popover clampOnMount className="left-0 top-[calc(100%+8px)] w-52 p-3">
        <div className="flex items-center gap-2">
          <span
            className={pop.fg}
            style={{ filter: `drop-shadow(0 0 6px ${pop.glow})` }}
          >
            {icon}
          </span>
          <span className="text-[12px] font-extrabold text-white">{label}</span>
        </div>
        {desc && (
          <p className="mt-1.5 text-[10.5px] leading-snug text-ink-300">{desc}</p>
        )}
      </Popover>
    </span>
  );
}

export function HeaderActionRow({
  mint,
  xHandle,
  xHref,
  website,
  webHref,
  telegram,
  creatorRef,
}: {
  /** Token mint — keys the Watchlist star into the app's real favorites
   *  store (the same set the bottom bar's Watchlist drawer lists). */
  mint: string;
  xHandle: string | null;
  /** Real destination, or null when the launch linked no X account. */
  xHref: string | null;
  website: string | null;
  webHref: string | null;
  telegram: string | null;
  creatorRef?: React.RefObject<HTMLElement | null>;
}) {
  const launch = useTv2Launch();
  const rewards = useDiamondRewards();
  const [hearted, setHearted] = useState(false);
  // Real watchlist membership — shared with the DEX star column, cue-card
  // stars and the Watchlist drawer (localStorage-synced across the tree).
  const favorites = useLocalFavorites();
  const watched = favorites.has(mint);

  // Per-token heart + diamond TOTALS have no backing store: serializeForCard
  // pins heartCount/diamondReward to null for real rows, and MarketEngagement is
  // keyed to prediction markets, not mints. These counters used to be seeded off
  // a hash of the @handle ("200 + seed % 9800"), so every token displayed a
  // confident five-figure like count that meant nothing.
  //
  // The counts are therefore hidden until an aggregate exists. The BUTTONS stay
  // live — hearting still fires the app's real DiamondRewards effect, and the
  // bonding-bar milestone credit below still animates — we just don't assert a
  // total we can't measure.
  const [sessionDiamonds, setSessionDiamonds] = useState(0);

  // The bonding-curve bar (CHANGE #4) credits this counter on each milestone.
  useEffect(() => {
    const onCredit = (e: Event) => {
      const amount = (e as CustomEvent<number>).detail || 0;
      setSessionDiamonds((c) => c + amount);
    };
    window.addEventListener("tv2:diamond-credit", onCredit);
    return () => window.removeEventListener("tv2:diamond-credit", onCredit);
  }, []);

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
      {/* 2026-08-27: WIRED TO THE REAL ALERT ENGINE. This used to flash
          "coming soon" because nothing evaluated an alert. The same
          AlertAnchor backs every bell in the app, so an alert armed from
          this tile appears in the center dock's Alerts panel and the
          notification bell with no per-surface wiring. */}
      <AlertAnchor subjectId={mint} subjectLabel={launch.ticker}>
        {({ toggle, armed }) => (
          <HeaderGridIcon
            tone={armed > 0 ? "green" : "neutral"}
            label={armed > 0 ? `Alerts (${armed})` : "Alerts"}
            desc="Get price & activity alerts for this token."
            icon={<Bell size={15} fill={armed > 0 ? "currentColor" : "none"} />}
            onClick={toggle}
          />
        )}
      </AlertAnchor>
      <HeaderGridIcon
        tone={watched ? "yellow" : "neutral"}
        label={watched ? "On your watchlist" : "Watchlist"}
        desc={
          watched
            ? "Remove this token from your watchlist."
            : "Add this token to your watchlist."
        }
        icon={<Star size={15} fill={watched ? "currentColor" : "none"} />}
        onClick={() => {
          const nowOn = favorites.toggle(mint);
          flashItemToast(
            nowOn ? "Added to your watchlist" : "Removed from your watchlist"
          );
        }}
      />
      {telegram && (
        <HeaderGridIcon
          tone="neutral"
          label="Telegram"
          desc="Join the Telegram community for this token."
          href={
            /^https?:\/\//i.test(telegram)
              ? telegram
              : `https://t.me/${telegram.replace(/^@/, "")}`
          }
          icon={<Send size={15} />}
        />
      )}
      {website && webHref && (
        <HeaderGridIcon
          tone="neutral"
          label="Website"
          desc={website}
          href={webHref}
          icon={<Globe size={15} />}
        />
      )}
      {xHandle && xHref && (
        <HeaderGridIcon
          tone="neutral"
          label="X / Twitter"
          desc={xHandle}
          href={xHref}
          icon={<XLogo size={14} />}
        />
      )}
      {/* Creator Rewards + Liquidity have no wired flow yet. HeaderGridIcon
          falls back to <button onClick={undefined}> when it gets neither href
          nor onClick, so both used to mount as a toned ring with a hover state
          and a tooltip promising behaviour, and swallow every click in silence
          — exactly what Alerts above was fixed for on 2026-08-10. Same house
          treatment here rather than a third dead tile. */}
      <HeaderGridIcon
        tone="green"
        label="Creator Rewards"
        desc="Smart-contract creator rewards earned from this token's activity."
        icon={<HandCoins size={15} />}
        onClick={() => flashItemToast("Creator rewards — coming soon")}
      />
      <HeaderGridIcon
        tone="blue"
        label="Liquidity"
        desc="Add liquidity to the pool and earn a share of trading fees."
        icon={<Droplet size={16} fill="currentColor" strokeWidth={1.5} />}
        onClick={() => flashItemToast("Add liquidity — coming soon")}
      />
      <HeaderGridIcon
        plain
        wide
        tone="rose"
        label="Likes"
        desc="Like this token — sends a Diamond to you and the creator."
        count={hearted ? "1" : undefined}
        icon={<Heart size={15} fill="currentColor" />}
        onClick={(e) => {
          if (hearted) return;
          setHearted(true);
          const diamondRect =
            document
              .querySelector('button[aria-label="Diamond rewards"]')
              ?.getBoundingClientRect() ?? null;
          rewards?.rewardFromHeart({
            heartRect: e.currentTarget.getBoundingClientRect(),
            diamondRect,
            creatorRect: creatorRef?.current?.getBoundingClientRect() ?? null,
            amount: 1,
          });
        }}
      />
      <HeaderGridIcon
        plain
        wide
        tone="green"
        label="Diamond rewards"
        desc="Diamond reward points earned from engagement on this token."
        count={sessionDiamonds > 0 ? fmtCompact(sessionDiamonds) : undefined}
        icon={<DiamondGlyph size={15} />}
      />
    </div>
  );
}
