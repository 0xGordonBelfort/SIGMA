"use client";

// Collections — launchpad cue card. BountyCard proportions (chunky 4:3 media,
// floating text block) on the Diamond Marketplace tier-tone palette. Media
// carries the status pill top-left, an items chip top-right, and the LED
// clock bottom-left (mint window while LIVE, launch countdown while
// UPCOMING). Below: title, the glowing mint price vs the status action, the
// mint progress bar, then ONE bottom row — square-rounded creator avatar +
// @handle + badges (a Δ only ever renders beside a gold check) on the left,
// bare engagement metrics + the vertical share kebab on the right. Hearting
// fires the app-wide DiamondRewards bus: one heart floats up, the diamond
// metric explodes, one diamond flies to the left-nav PTS counter and one to
// the creator's avatar in this row.

import { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { formatCompactAmount } from "@/lib/bagwork/format";
import type { CollectionVM } from "@/lib/collections/types";
import { CollectionShareMenu } from "./CollectionShareMenu";

// Button grammar — identical constants to BountyCard/AuctionCard.
const BTN =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition-all duration-150 ease-out will-change-transform active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none";
const LIFT = "hover:-translate-y-px";
const PRIMARY = "bg-green-500 text-black hover:bg-green-400";
const NEUTRAL = "bg-ink-800 text-ink-200 ring-1 ring-inset ring-white/5 hover:bg-ink-700";

// Status pills — bagwork TONE grammar (money states solid, in-flight glassy).
const PILL: Record<CollectionVM["status"], { label: string; cls: string; tip: string }> = {
  LIVE: {
    label: "Minting",
    cls: "bg-green-400 text-black shadow-[0_0_14px_rgba(74,222,128,0.35)]",
    tip: "Minting now — the clock is the mint window",
  },
  UPCOMING: {
    label: "Upcoming",
    cls: "bg-white/10 text-white ring-1 ring-inset ring-white/20 backdrop-blur-sm",
    tip: "Scheduled — the clock counts down to launch",
  },
  SOLD_OUT: {
    label: "Sold out",
    cls: "bg-black/60 text-green-300 ring-1 ring-inset ring-green-400/40 backdrop-blur-sm",
    tip: "Fully minted",
  },
};

// Platform heart cooldown — same pre-gate as BountyCard / LiveCardReactions.
const HEART_COOLDOWN_MS = 60 * 60 * 1000;

/** Media tone: marketplace tier gradient, violet mystery tone for tierless. */
function mediaStyle(tier: CollectionVM["tier"]): React.CSSProperties {
  if (tier) return { background: TIERS[tier].cardBg };
  return {
    background:
      "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)",
  };
}

function priceGlyph(currency: CollectionVM["currency"]) {
  return currency === "SOL" ? "◎" : "◆";
}

function formatPrice(c: CollectionVM) {
  return c.currency === "SOL"
    ? c.mintPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })
    : Math.round(c.mintPrice).toLocaleString("en-US");
}

export function CollectionCard({
  collection: c,
  onMint,
}: {
  collection: CollectionVM;
  onMint?: (c: CollectionVM) => void;
}) {
  const pill = PILL[c.status];
  const glyphColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  const pct = c.supply > 0 ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;

  // Badge pairing rule (BountyCard): a Δ never renders alone — only alongside
  // a gold check. The collection's own verified flag adds the gold check when
  // the creator's badges don't already carry one.
  const rawBadges = c.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  // ── Hearts: the app-wide DiamondRewards bus — the exact BountyCard wiring.
  const rewards = useDiamondRewards();
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const [hearts, setHearts] = useState(c.hearts);
  const [diamonds, setDiamonds] = useState(c.diamonds);
  const [rewardPulse, setRewardPulse] = useState(0);
  const [lastHeartAt, setLastHeartAt] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartKey = `sigma:heart:collection:${c.id}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t)) setLastHeartAt(t);
    } catch {
      /* localStorage unavailable — in-memory only */
    }
  }, [heartKey]);
  useEffect(
    () => () => {
      if (noteTimer.current) clearTimeout(noteTimer.current);
    },
    []
  );

  function showNote(msg: string) {
    setNote(msg);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 1800);
  }

  async function onHeart() {
    if (c.viewerIsCreator && !c.demo) {
      showNote("Can't heart your own");
      return;
    }
    if (lastHeartAt && Date.now() - lastHeartAt < HEART_COOLDOWN_MS) {
      showNote("1 heart per hour");
      return;
    }
    const t = Date.now();
    setLastHeartAt(t);
    try {
      window.localStorage.setItem(heartKey, String(t));
    } catch {
      /* ignore persistence failure */
    }
    setHearts((h) => h + 1);
    setDiamonds((d) => d + 1);
    setRewardPulse((n) => n + 1);
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = creatorRef.current?.getBoundingClientRect() ?? null;
    if (heartRect) rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1 });
    if (c.demo) return; // sample rows celebrate locally, no write
    try {
      const res = await fetch(`/api/collections/${c.id}/heart`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setHearts((h) => Math.max(0, h - 1));
        setDiamonds((d) => Math.max(0, d - 1));
        if (res.status === 429) {
          showNote("1 heart per hour");
        } else {
          showNote(data.error === "OWN_COLLECTION" ? "Can't heart your own" : "Couldn't heart");
          setLastHeartAt(null);
          try {
            window.localStorage.removeItem(heartKey);
          } catch {
            /* ignore */
          }
        }
      } else if (typeof data.hearts === "number") {
        const total = data.hearts as number;
        setHearts((prev) => (total >= prev ? total : prev));
        setDiamonds((prev) => (total >= prev ? total : prev));
      }
    } catch {
      /* network error — keep the optimistic value, self-heals next load */
    }
  }

  return (
    <article className="group flex min-w-0 flex-col gap-2.5 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Media — chunky 4:3 on the tier tone (BountyCard proportions) */}
      <div
        className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={mediaStyle(c.tier)}
      >
        {c.bannerUrl ? (
          <img
            src={c.bannerUrl}
            alt=""
            aria-hidden
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 grid place-items-center text-[64px] transition-transform duration-300 group-hover:scale-[1.04]"
            style={{ color: glyphColor, filter: "drop-shadow(0 6px 24px rgba(0,0,0,0.6))" }}
          >
            {c.glyph}
          </div>
        )}
        {/* legibility scrim */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.6) 100%)" }}
        />

        {/* status pill — top-left */}
        <span
          title={pill.tip}
          className={cn("absolute left-2 top-2 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide", pill.cls)}
        >
          {pill.label}
        </span>

        {/* items chip — top-right (ticker slot) */}
        <span
          title={`${c.supply.toLocaleString()} items in this collection`}
          className="absolute right-2 top-2 z-10 rounded-md border border-white/15 bg-black/60 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-widest text-white backdrop-blur-md"
        >
          {formatCompactAmount(c.supply)} items
        </span>

        {/* LED clock ON the media — mint window (LIVE) / launch (UPCOMING) */}
        {c.clockIso ? (
          <span className="absolute bottom-2 left-2 z-10" title={c.status === "UPCOMING" ? "Launches in" : "Mint window"}>
            <DigitalClock deadlineIso={c.clockIso} size="sm" />
          </span>
        ) : null}
      </div>

      {/* Content — floating text block, BountyCard grammar */}
      <div className="flex flex-1 flex-col px-0.5">
        <h3 className="line-clamp-1 text-[15px] font-extrabold leading-snug text-white">{c.name}</h3>

        {/* Mint price vs the status action */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-baseline gap-1.5" title={c.status === "SOLD_OUT" ? "Minted-out price" : "Mint price"}>
            <span
              className="shrink-0 font-mono text-[17px] font-extrabold leading-none text-green-300"
              style={{ textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
            >
              {priceGlyph(c.currency)} {formatPrice(c)}
            </span>
            <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink-500">mint</span>
          </span>
          {c.status === "LIVE" ? (
            <button type="button" onClick={() => onMint?.(c)} className={cn(BTN, LIFT, PRIMARY, "min-w-[84px]")}>
              Mint
            </button>
          ) : c.status === "UPCOMING" ? (
            <button type="button" onClick={() => onMint?.(c)} className={cn(BTN, LIFT, NEUTRAL, "min-w-[84px]")}>
              Notify me
            </button>
          ) : (
            <button type="button" onClick={() => onMint?.(c)} className={cn(BTN, LIFT, NEUTRAL, "min-w-[84px]")}>
              View
            </button>
          )}
        </div>

        {/* Mint progress */}
        <div className="mt-2.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-ink-800 ring-1 ring-inset ring-white/5">
            <div
              className="h-full rounded-full transition-[width] duration-700 ease-out"
              style={{
                width: `${pct}%`,
                background: "linear-gradient(90deg, rgba(34,197,94,0.7), rgba(134,239,172,1))",
                boxShadow: "0 0 8px rgba(74,222,128,0.45)",
              }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[10.5px] font-semibold tabular-nums text-ink-500">
            <span>
              <span key={c.minted} className="sigma-count-pop inline-block text-green-300">
                {c.minted.toLocaleString()}
              </span>{" "}
              / {c.supply.toLocaleString()} minted
            </span>
            <span>{pct}%</span>
          </div>
        </div>

        {/* Bottom row — creator (square-rounded avatar + handle + badges) left,
            bare metrics + the vertical share kebab right */}
        <div className="mt-2.5 flex items-center gap-2">
          {/* Ref'd wrapper: the rewards bus flies the creator's diamond here. */}
          <span ref={creatorRef} className="relative h-7 w-7 shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-inset ring-white/10">
            {c.creator.avatarUrl ? (
              <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden className="grid h-full w-full place-items-center text-[11px] font-extrabold uppercase text-ink-300">
                {c.creator.username.slice(0, 2)}
              </span>
            )}
          </span>
          <span className="min-w-0 truncate text-[12px] font-semibold text-ink-300">@{c.creator.username}</span>
          <BadgeRow badges={displayBadges} size={14} max={2} />

          <span className="ml-auto flex shrink-0 items-center gap-2.5">
            {/* Diamonds — exact platform glyph; the burst originates here */}
            <span
              ref={diamondChipRef}
              title="Diamonds earned from hearts — you and the creator each get 1 per heart"
              className="relative inline-flex items-center gap-1 text-[13px] font-extrabold tabular-nums text-green-300"
              style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)" }}
            >
              <DiamondGlyph size={14} className="shrink-0" />
              <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
              {rewardPulse > 0 ? (
                <span
                  key={`p-${rewardPulse}`}
                  className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[12px] font-extrabold text-green-300"
                >
                  +1
                </span>
              ) : null}
            </span>

            {/* Heart — tappable, fires the app-wide reward bus */}
            <button
              ref={heartBtnRef}
              type="button"
              onClick={onHeart}
              title="Heart this collection — you and the creator each earn a diamond. Once per hour."
              aria-label={`Heart ${c.name}`}
              className="relative inline-flex items-center gap-1 text-[13px] font-extrabold tabular-nums text-rose-300 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:scale-110 hover:text-rose-200 active:scale-90"
            >
              <Heart size={14} fill="currentColor" strokeWidth={0} />
              <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
              {note ? (
                <span className="absolute -top-6 right-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
                  {note}
                </span>
              ) : null}
            </button>

            {/* Vertical share kebab — Post · Quote Post · React · DM · Pin */}
            <CollectionShareMenu collection={c} />
          </span>
        </div>
      </div>
    </article>
  );
}
