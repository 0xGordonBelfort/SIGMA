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
      : cn("rounded-lg ring-1 ring-inset", wide ? "w-16 gap-1" : "w-8", toneCls)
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
      <Popover className="left-0 top-[calc(100%+8px)] w-52 p-3">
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
  xHandle,
  xHref,
  website,
  webHref,
  telegram,
  creatorRef,
}: {
  xHandle: string | null;
  /** Real destination, or null when the launch linked no X account. */
  xHref: string | null;
  website: string | null;
  webHref: string | null;
  telegram: string | null;
  creatorRef?: React.RefObject<HTMLElement | null>;
}) {
  const rewards = useDiamondRewards();
  const [hearted, setHearted] = useState(false);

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
      <HeaderGridIcon
        tone="neutral"
        label="Alerts"
        desc="Get price & activity alerts for this token."
        icon={<Bell size={15} />}
      />
      <HeaderGridIcon
        tone="neutral"
        label="Watchlist"
        desc="Add this token to your watchlist."
        icon={<Star size={15} />}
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
      <HeaderGridIcon
        tone="green"
        label="Creator Rewards"
        desc="Smart-contract creator rewards earned from this token's activity."
        icon={<HandCoins size={15} />}
      />
      <HeaderGridIcon
        tone="blue"
        label="Liquidity"
        desc="Add liquidity to the pool and earn a share of trading fees."
        icon={<Droplet size={16} fill="currentColor" strokeWidth={1.5} />}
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
