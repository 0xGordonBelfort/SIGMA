"use client";

// Bag Work — cue card, Pump.fun-GO blend on the Sigma ink/green system.
// Chunky 4:3 media carries a solid OPEN pill top-left, a TEXT-ONLY meme-coin
// ticker top-right ($SYMBOL, no icon), and BARE engagement metrics: diamonds
// bottom-left (the exact platform DiamondGlyph, unfilled), a tappable heart
// bottom-right. Hearting fires the app-wide DiamondRewards bus — the SAME
// sequence as Live Rooms / 4U cue cards: one heart floats up from the heart
// button, a diamond burst explodes from the diamond metric, one diamond flies
// down to the left-nav PTS counter (which self-registers with the bus; the
// frozen nav is never touched) and one to the creator's avatar. Creator AND
// hearter each earn 1 green diamond, once per hour per user (localStorage
// pre-gate + server hourBucket). While the viewer's own claim is live, their
// primary action IS the LED clock; hovering flips it to the action label.
// Floating text block below: the TITLE LINE carries the vertical share menu
// (right-aligned, title keeps pr-8 clearance), then a muted byline (34px
// avatar to match Live Rooms/feed; a Δ only ever renders beside a gold
// check), description, participation line, and the big-dollar reward beside
// the action. Raised hover-lift everywhere.

import { useEffect, useRef, useState } from "react";
import { Ban, Heart, Users, Trophy, Check } from "lucide-react";
import { SquareAvatar } from "./SquareAvatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { cn } from "@/lib/utils";
import { currencyGlyph, currencyRgb, formatUsd, formatCompactAmount } from "@/lib/bagwork/format";
import {
  canCancel,
  canClaim,
  canRedeem,
  canReview,
  canSubmit,
  statusMeta,
  type StatusTone,
} from "@/lib/bagwork/state";
import type { BountyVM } from "@/lib/bagwork/types";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { DigitalClock } from "./DigitalClock";
import { BountyShareMenu } from "./BountyShareMenu";

export type BountyActionKind = "claim" | "submit" | "review" | "redeem" | "cancel" | "abandon" | "fund";

// Status pills — money states solid (Pump.fun), in-flight states glassy tints.
const TONE: Record<StatusTone, string> = {
  open: "bg-green-400 text-black shadow-[0_0_14px_rgba(74,222,128,0.35)]",
  claimed: "bg-amber-400 text-black",
  review: "bg-blue-500/20 text-blue-200 ring-1 ring-inset ring-blue-400/45 backdrop-blur-sm",
  approved: "bg-green-500/20 text-green-200 ring-1 ring-inset ring-green-400/50 backdrop-blur-sm",
  done: "bg-black/60 text-green-300 ring-1 ring-inset ring-green-400/40 backdrop-blur-sm",
  expired: "bg-rose-500/20 text-rose-200 ring-1 ring-inset ring-rose-400/45 backdrop-blur-sm",
  canceled: "bg-black/60 text-ink-300 ring-1 ring-inset ring-white/15 backdrop-blur-sm",
};

const TIP: Record<StatusTone, string> = {
  open: "Open — claim it and the work window starts",
  claimed: "Claimed — one worker has it locked",
  review: "Submitted — waiting on the poster's review",
  approved: "Approved — the reward is redeemable",
  done: "Redeemed — reward paid out from escrow",
  expired: "Expired — reopening for the next claimer",
  canceled: "Canceled — escrow refunded to the poster",
};

// Buttons — raised hover-lift + press, no white.
const BTN =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition-all duration-150 ease-out will-change-transform active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none";
const LIFT = "hover:-translate-y-px";
const PRIMARY = "bg-green-500 text-black hover:bg-green-400";
const NEUTRAL = "bg-ink-800 text-ink-200 ring-1 ring-inset ring-white/5 hover:bg-ink-700";

// Matches the platform heart cooldown (LiveCardReactions / CueCardAvatar):
// one heart per item per hour, pre-gated client-side so the un-cancellable
// rewards-bus animation only fires on taps that will count.
const HEART_COOLDOWN_MS = 60 * 60 * 1000;

function Spinner() {
  return <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}

// Takes a Date because it is handed to <RelativeTime format=...>, which owns
// the mount gate that keeps this clock-dependent string out of the SSR pass.
function timeAgo(d: Date): string {
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** CLAIMED/SUBMITTED primary action: live LED clock at rest, action on hover.
 *  On touch devices (no hover) the first tap REVEALS the label for 2.5s and
 *  the second tap fires — so nobody triggers Submit/Approve by tapping what
 *  looks like a passive clock. */
function ClockButton({
  deadlineIso,
  label,
  onClick,
  busy = false,
  actionable = true,
}: {
  deadlineIso: string;
  label: string;
  onClick?: () => void;
  busy?: boolean;
  actionable?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleClick() {
    if (!actionable) return;
    const noHover =
      typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;
    if (noHover && !revealed) {
      setRevealed(true);
      if (revealTimer.current) clearTimeout(revealTimer.current);
      revealTimer.current = setTimeout(() => setRevealed(false), 2500);
      return;
    }
    if (revealTimer.current) clearTimeout(revealTimer.current);
    setRevealed(false);
    onClick?.();
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={handleClick}
      title={actionable ? `${label} — the clock is the work window` : "In review — waiting on the poster"}
      className={cn(
        "group/clock relative inline-flex h-8 min-w-[104px] items-center justify-center overflow-hidden rounded-lg bg-black/70 px-3 ring-1 ring-inset ring-white/10 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px disabled:opacity-50 disabled:pointer-events-none",
        actionable ? "active:scale-[0.97]" : "cursor-default"
      )}
    >
      <span className={cn("transition-opacity duration-150 group-hover/clock:opacity-0", revealed && "opacity-0")}>
        <DigitalClock deadlineIso={deadlineIso} size="bare" />
      </span>
      <span
        className={cn(
          "absolute inset-0 flex items-center justify-center gap-1.5 text-[12.5px] font-bold opacity-0 transition-opacity duration-150 group-hover/clock:opacity-100",
          revealed && "opacity-100",
          actionable ? "bg-green-500 text-black" : "bg-ink-800 text-ink-200"
        )}
      >
        {busy ? <Spinner /> : label}
      </span>
    </button>
  );
}

export function BountyCard({
  bounty,
  busy = false,
  cancelPending = false,
  onAction,
}: {
  bounty: BountyVM;
  busy?: boolean;
  /** A confirmed refund signature for this bounty is stashed in this
   *  browser (the board scans localStorage) — the money already left the
   *  escrow and only the DB record is missing. See Actions. */
  cancelPending?: boolean;
  onAction: (action: BountyActionKind, bounty: BountyVM) => void;
}) {
  const meta = statusMeta(bounty);
  const r = bounty.reward;
  const rgb = currencyRgb(r.currency);
  const mine = bounty.viewerIsPoster || !!bounty.viewerClaim;
  const media = bounty.graphicUrl ?? r.imageUrl;
  const bigGlyph = r.currency === "TOKEN" ? r.symbol.slice(0, 2).toUpperCase() : currencyGlyph(r.currency);

  // Badge pairing rule: a Δ never renders alone — only alongside a gold check
  // (org owner / founder). The hollow Matrix green seal stands on its own.
  const rawBadges = bounty.poster.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  // ── Hearts: the app-wide DiamondRewards bus (same as Live Rooms / 4U cards):
  // one heart floats up, the diamond metric explodes, one diamond flies to the
  // left-nav counter + one to the creator's avatar. Pre-gated 1/hour via
  // localStorage (the bus can't be cancelled mid-flight); server hourBucket
  // stays authoritative.
  const rewards = useDiamondRewards();
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const [hearts, setHearts] = useState(bounty.hearts);
  const [diamonds, setDiamonds] = useState(bounty.diamonds);
  const [rewardPulse, setRewardPulse] = useState(0); // re-keys the "+1" chip
  const [lastHeartAt, setLastHeartAt] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartKey = `sigma:heart:bounty:${bounty.id}`;

  // Hydrate the persisted last-heart time (same pattern as LiveCardReactions).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t)) setLastHeartAt(t);
    } catch {
      /* localStorage unavailable — in-memory only */
    }
  }, [heartKey]);

  function showNote(msg: string) {
    setNote(msg);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 1800);
  }

  async function onHeart() {
    if (bounty.viewerIsPoster && !bounty.demo) {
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
    if (bounty.demo) return; // sample rows celebrate locally, no write
    try {
      const res = await fetch(`/api/bagwork/bounties/${bounty.id}/heart`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setHearts((h) => Math.max(0, h - 1));
        setDiamonds((d) => Math.max(0, d - 1));
        if (res.status === 429) {
          showNote("1 heart per hour"); // cross-device cooldown — keep the local stamp
        } else {
          showNote(data.error === "OWN_BOUNTY" ? "Can't heart your own" : "Couldn't heart");
          setLastHeartAt(null);
          try {
            window.localStorage.removeItem(heartKey);
          } catch {
            /* ignore */
          }
        }
      } else if (typeof data.hearts === "number") {
        // Reconcile UP to the server aggregate (everyone's hearts), never
        // down. Diamonds mirror the same counter (1 diamond per heart), so
        // reconcile both or the two chips drift apart.
        const total = data.hearts as number;
        setHearts((prev) => (total >= prev ? total : prev));
        setDiamonds((prev) => (total >= prev ? total : prev));
      }
    } catch {
      /* network error — keep the optimistic value, self-heals next load */
    }
  }

  const act = (a: BountyActionKind) => () => onAction(a, bounty);

  return (
    <article className="group flex flex-col gap-2.5 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Media — SQUARE 1:1, image-first (matches the predictions / creator-
          token / pre-sale cue cards' aspect-square art). */}
      <div
        className={cn(
          "relative aspect-square w-full overflow-hidden rounded-xl bg-ink-950 ring-1 ring-inset transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]",
          mine ? "ring-green-400/45" : "ring-white/5 group-hover:ring-white/15"
        )}
      >
        {media ? (
          <img
            src={media}
            alt=""
            aria-hidden
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 flex items-center justify-center transition-transform duration-300 group-hover:scale-[1.04]"
            style={{ background: `radial-gradient(circle at 50% 42%, rgba(${rgb},0.22), rgba(0,0,0,0) 62%)` }}
          >
            <span className="font-mono text-6xl font-black text-white/85" style={{ filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))" }}>
              {bigGlyph}
            </span>
          </div>
        )}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.6) 100%)" }}
        />

        {/* Top-left — status pill (+ unfunded marker for the poster) */}
        <div className="absolute left-2 top-2 flex flex-col items-start gap-1.5">
          <span
            title={TIP[meta.tone]}
            className={cn("rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide", TONE[meta.tone])}
          >
            {meta.label}
          </span>
          {bounty.viewerIsPoster && bounty.escrowStatus === "UNFUNDED" ? (
            <span
              title="Only you can see this draft. Hit Fund now to escrow the reward and put it on the board."
              className="rounded-md bg-amber-400/15 px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide text-amber-300 ring-1 ring-inset ring-amber-400/40 backdrop-blur-sm"
            >
              Draft · fund to go live
            </span>
          ) : null}
        </div>

        {/* Top-right — meme-coin ticker, text only (no icon) */}
        {r.currency === "TOKEN" ? (
          <span
            title={`Reward paid in $${r.symbol}`}
            className="absolute right-2 top-2 rounded-md border border-white/15 bg-black/60 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-widest text-white backdrop-blur-md"
          >
            ${r.symbol}
          </span>
        ) : null}

      </div>

      {/* Content — creator row first (below the graphic's bottom-left), then
          the title, then the metrics. */}
      <div className="flex flex-1 flex-col px-0.5">
        {/* Creator row — avatar + @handle + affiliate badges as a single row;
            the ⋮ menu is kept at the top-right of the card (this topmost content
            row). The rewards bus flies the creator's diamond to the avatar. */}
        <div className="flex items-center gap-2">
          <span ref={creatorRef} className="inline-flex shrink-0">
            <SquareAvatar
              src={bounty.poster.avatarUrl}
              alt={bounty.poster.username}
              size={24}
              radius={6}
            />
          </span>
          <span className="min-w-0 truncate text-[12px] font-semibold text-ink-300">@{bounty.poster.username}</span>
          <BadgeRow badges={displayBadges} size={14} max={2} />
          <RelativeTime date={bounty.createdAt} format={timeAgo} className="ml-auto shrink-0 text-[10.5px] tabular-nums text-ink-500" />
          {/* Vertical three-dot menu — Post · Quote Post · React · Send via DM · Share to Live Room */}
          <span className="-mr-1 shrink-0">
            <BountyShareMenu bounty={bounty} />
          </span>
        </div>

        {/* Title — directly below the creator row, single-line truncate. */}
        <h3 className="mt-1.5 truncate text-[15px] font-extrabold leading-snug text-white">{bounty.title}</h3>

        <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-ink-400">{bounty.description}</p>

        {/* Multi-winner participation line */}
        {bounty.winners > 1 || bounty.activeClaims > 0 || bounty.submittedClaims > 0 ? (
          <div className="mt-2 flex items-center gap-2.5 text-[10.5px] font-semibold tabular-nums text-ink-500">
            <span className="inline-flex items-center gap-1" title="Winner slots awarded">
              <Trophy size={11} className="text-green-400/80" />
              {bounty.winnersApproved}/{bounty.winners} won
            </span>
            {bounty.activeClaims > 0 ? (
              <span className="inline-flex items-center gap-1" title="Workers currently on it">
                <Users size={11} />
                {bounty.activeClaims} working
              </span>
            ) : null}
            {bounty.submittedClaims > 0 ? (
              <span className="inline-flex items-center gap-1 text-blue-300/80" title="Submissions awaiting review">
                <Check size={11} />
                {bounty.submittedClaims} in review
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Bottom row — big-dollar reward + primary action (or live clock) */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-baseline gap-2" title="Reward held in on-chain escrow">
            {r.usd != null ? (
              <>
                <span
                  className="shrink-0 font-mono text-[17px] font-extrabold leading-none text-green-300"
                  style={{ textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
                >
                  {formatUsd(r.usd)}
                </span>
                <span className="truncate rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-ink-300 ring-1 ring-inset ring-white/5">
                  {r.symbol}
                </span>
              </>
            ) : r.currency === "SOL" ? (
              // USD-FIRST FALLBACK (founder 2026-08-30). This branch used to
              // render `r.compact` + `r.symbol` — i.e. "3.5 SOL" — in the same
              // big green slot the dollar figure occupies, so an oracle outage
              // silently swapped the denomination of the headline rather than
              // withholding it. No trading surface does that: TradeViewV2 and
              // DockSemiExpanded both render an em-dash rather than the SOL
              // figure they already hold.
              //
              // Only SOL withholds. USDC and meme-coin rewards fall through to
              // the count below, because for those the COUNT IS THE REWARD
              // (PostBountyModal:253-256) — withholding it would hide the
              // actual prize, not protect the reader from a bad conversion.
              <>
                <span
                  className="shrink-0 font-mono text-[17px] font-extrabold leading-none text-ink-500"
                  title="Live price unavailable"
                >
                  —
                </span>
                <span className="font-mono text-[11px] font-bold text-ink-400">{r.symbol}</span>
              </>
            ) : (
              <>
                <span
                  className="shrink-0 font-mono text-[17px] font-extrabold leading-none text-green-300"
                  style={{ textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
                >
                  {r.compact}
                </span>
                <span className="font-mono text-[11px] font-bold text-ink-400">{r.symbol}</span>
              </>
            )}
            {bounty.winners > 1 ? (
              <span className="shrink-0 font-mono text-[10.5px] text-ink-500" title={`Split across ${bounty.winners} winners`}>
                · {bounty.winners}×
              </span>
            ) : null}
          </span>

          <div className="flex shrink-0 items-center gap-2">
            <Actions bounty={bounty} busy={busy} cancelPending={cancelPending} act={act} />
          </div>
        </div>

        {/* Reactions — ◆ diamonds at the very bottom-LEFT of the whole card, ♥
            heart at the very bottom-RIGHT, outside the graphic (cue-card
            ◆-left / ♥-right grammar). The ◆ chip = the DiamondRewards burst
            origin; the ♥ button fires the app-wide reward bus. */}
        <div className="mt-2.5 flex items-center justify-between">
          <span
            ref={diamondChipRef}
            title="Diamonds earned from hearts — you and the creator each get 1 per heart"
            className="relative inline-flex items-center gap-1.5 text-[14px] font-extrabold tabular-nums text-green-300"
            style={{ textShadow: "0 0 8px rgba(74,222,128,0.4)" }}
          >
            <DiamondGlyph size={16} className="shrink-0" />
            <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
            {/* Platform "+1" chip — same reward pulse as the 4U cue cards. */}
            {rewardPulse > 0 ? (
              <span
                key={`p-${rewardPulse}`}
                className="sigma-bond-reward pointer-events-none absolute -top-4 left-1 text-[12px] font-extrabold text-green-300"
              >
                +1
              </span>
            ) : null}
          </span>

          <div className="relative inline-flex items-center">
            {note ? (
              <span className="absolute -top-6 right-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
                {note}
              </span>
            ) : null}
            <button
              ref={heartBtnRef}
              type="button"
              onClick={onHeart}
              title="Heart this bounty — you and the creator each earn a diamond. Once per hour."
              aria-label="Heart this bounty"
              className="inline-flex items-center gap-1.5 text-[14px] font-extrabold tabular-nums text-rose-300 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:scale-110 hover:text-rose-200 active:scale-90"
            >
              <Heart size={15} fill="currentColor" strokeWidth={0} />
              <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function AbandonIcon({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title="Abandon this claim — the bounty reopens"
      aria-label="Abandon"
      disabled={busy}
      onClick={onClick}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-rose-300 ring-1 ring-inset ring-rose-500/25 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-rose-500/10 active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
    >
      <Ban size={15} />
    </button>
  );
}

function Actions({
  bounty,
  busy,
  cancelPending = false,
  act,
}: {
  bounty: BountyVM;
  busy: boolean;
  cancelPending?: boolean;
  act: (a: BountyActionKind) => () => void;
}) {
  const spin = busy ? <Spinner /> : null;
  const vc = bounty.viewerClaim;
  // Your personal work window drives the clock (ACTIVE/SUBMITTED only).
  const clockIso = vc && (vc.status === "ACTIVE" || vc.status === "SUBMITTED") ? vc.expiresAt : null;

  // ── A STASHED REFUND OUTRANKS EVERYTHING ELSE ON THE POSTER'S CARD ──
  // The refund already confirmed on chain; only the DB record is missing.
  // canCancel() demands zero live claims, but the very case that strands a
  // refund is a worker claiming while it confirmed — so after any refetch the
  // card showed "Review N" / "View claims" and the resume path was
  // unreachable, leaving the row OPEN/FUNDED over an empty escrow. The cancel
  // route records a signature-carrying refund whatever the claim state (and
  // answers ALREADY_SETTLED on a row the claim route already mirrored to
  // CANCELED/REFUNDED, which clears the stash), so offer it on exactly those
  // two states. doSimpleAction skips the preflight when a stash exists.
  if (
    cancelPending &&
    bounty.viewerIsPoster &&
    (bounty.status === "OPEN" ||
      (bounty.status === "CANCELED" && bounty.escrowStatus === "REFUNDED"))
  ) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={act("cancel")}
        title="Your refund already landed on chain — record it to close the listing"
        className={cn(BTN, LIFT, PRIMARY)}
      >
        {spin ?? "Finish cancel"}
      </button>
    );
  }

  // Poster's unfunded draft: the reward isn't in escrow, so nothing else is
  // actionable — Fund now (reopens the create modal at Review & Fund) or
  // Cancel (discard the listing).
  if (bounty.viewerIsPoster && bounty.escrowStatus === "UNFUNDED" && bounty.status === "OPEN") {
    return (
      <>
        <button
          type="button"
          disabled={busy}
          onClick={act("cancel")}
          title="Discard this unfunded bounty"
          className={cn(BTN, LIFT, NEUTRAL)}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={act("fund")}
          title="Fund the escrow — your bounty goes live the moment the deposit lands"
          className={cn(BTN, LIFT, PRIMARY)}
        >
          {spin ?? "Fund now"}
        </button>
      </>
    );
  }

  // Poster: review queue (approve happens inside the submissions modal).
  if (canReview(bounty)) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={act("review")}
        title="Review submissions and award winner slots"
        className={cn(BTN, LIFT, PRIMARY)}
      >
        {spin ?? `Review ${bounty.submittedClaims}`}
      </button>
    );
  }

  if (canClaim(bounty)) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={act("claim")}
        title="Join this bounty — your own work window starts now"
        className={cn(BTN, LIFT, PRIMARY)}
      >
        {spin ?? "Claim"}
      </button>
    );
  }

  if (vc) {
    // Listing closed (all slots paid / canceled) while this worker's claim
    // is still live: the pipeline is dead — no submit, no review coming —
    // but abandoning must stay reachable so the claim doesn't sit until the
    // cron expires it. (statusMeta already shows the terminal state.)
    if (bounty.status !== "OPEN" && (vc.status === "ACTIVE" || vc.status === "SUBMITTED")) {
      return (
        <>
          <AbandonIcon busy={busy} onClick={act("abandon")} />
          <span
            className={cn(BTN, NEUTRAL, "cursor-default")}
            title="This bounty closed before your claim finished — no more slots can be won"
          >
            Bounty closed
          </span>
        </>
      );
    }
    if (canSubmit(bounty)) {
      return (
        <>
          <AbandonIcon busy={busy} onClick={act("abandon")} />
          {clockIso ? (
            <ClockButton deadlineIso={clockIso} label="Submit work" onClick={act("submit")} busy={busy} />
          ) : (
            <button type="button" disabled={busy} onClick={act("submit")} className={cn(BTN, LIFT, PRIMARY)}>
              {spin ?? "Submit work"}
            </button>
          )}
        </>
      );
    }
    if (canRedeem(bounty)) {
      return (
        <button
          type="button"
          disabled={busy}
          onClick={act("redeem")}
          title={bounty.winners > 1 ? "Redeem your share from escrow" : "Pull the reward out of escrow"}
          className={cn(BTN, LIFT, PRIMARY)}
        >
          {spin ?? (bounty.winners > 1 ? "Redeem share" : "Redeem")}
        </button>
      );
    }
    if (vc.status === "SUBMITTED") {
      return (
        <>
          <AbandonIcon busy={busy} onClick={act("abandon")} />
          {clockIso ? (
            <ClockButton deadlineIso={clockIso} label="In review" actionable={false} />
          ) : (
            <span className={cn(BTN, NEUTRAL, "cursor-default")}>In review</span>
          )}
        </>
      );
    }
    if (vc.status === "REDEEMED") {
      return (
        <span className={cn(BTN, "cursor-default bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/30")} title="Your share has been paid">
          <Check size={13} strokeWidth={3} /> Paid
        </span>
      );
    }
  }

  // Poster with people working but nothing to review yet.
  if (bounty.viewerIsPoster && (bounty.activeClaims > 0 || bounty.winnersApproved > 0) && bounty.status === "OPEN") {
    return (
      <button
        type="button"
        onClick={act("review")}
        title="See who's working + awarded slots"
        className={cn(BTN, LIFT, NEUTRAL)}
      >
        View claims
      </button>
    );
  }

  if (canCancel(bounty)) {
    return (
      <button type="button" disabled={busy} onClick={act("cancel")} title="Cancel and refund the escrow" className={cn(BTN, LIFT, NEUTRAL)}>
        {spin ?? "Cancel"}
      </button>
    );
  }

  return null;
}
