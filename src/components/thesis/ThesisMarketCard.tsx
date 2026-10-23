"use client";
// ThesisMarketCard — ONE card for a thesis market on every surface (founder
// correction 2026-10-23: "thesis markets are not prediction markets"): the
// token's trading modal, the DEX's Thesis Markets tab, the live room's
// Thesis Markets deck, the timeline post a new market auto-shares to.
//
// The card is the whole interaction: the question, the poster, the poster's
// opening side and size, the live odds, the pool; YES / NO with the hover
// prep ("Buy $X @ Nc") at the Quick Buy amount; quick-trade ON fires the
// paper-bet route, OFF opens the compact confirm; "you hold" when the viewer
// has a side. The ⋯ shares it: to the feed (a post quoting the market) and
// into the live Trading View's pinned area when one is open.
import { useState } from "react";
import Link from "next/link";
import { MoreHorizontal, Share, Pin, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { useQuickBuy } from "@/lib/quickbuy";
import { Avatar } from "@/components/ui/Avatar";
import { usePinnedItems } from "@/components/launchpad/pinnedItems";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import type { ThesisMarketRow } from "@/lib/thesisMarkets/list";

export function fmtOdds(p: number) {
  return `${Math.round(Math.max(0.01, Math.min(0.99, p)) * 100)}¢`;
}

/** Where the market's token is traded: a Sigma launch's full view, or the
 *  DEX's trading modal for an indexed pair. Never /prediction-markets. */
export function thesisMarketTokenHref(m: ThesisMarketRow): string {
  return m.token?.sigma ? tokenHref(m.tokenMint) : `/launchpad?tab=dex&v2=${encodeURIComponent(m.tokenMint)}`;
}

export function ThesisMarketCard({
  market,
  testIdPrefix = "thesis",
  showToken = false,
  onChanged,
}: {
  market: ThesisMarketRow;
  /** Each host's own test ids (`tv2-thesis` on the trading modal). */
  testIdPrefix?: string;
  /** Name the token (a chip linking to its trading view) — on the surfaces
   *  that list markets across tokens. */
  showToken?: boolean;
  /** After a buy or a share — the host re-reads its list. */
  onChanged?: () => void;
}) {
  const m = market;
  const quickBuy = useQuickBuy();
  const pinned = usePinnedItems();
  const [prep, setPrep] = useState<"YES" | "NO" | null>(null);
  const [confirm, setConfirm] = useState<{ side: "YES" | "NO"; stake: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);

  const yes = m.yesPrice;
  const no = 1 - m.yesPrice;
  const say = (msg: string) => setNote(msg);
  // The stake a hover promises and a tap sends — the Quick Buy amount, or
  // $25 while it is unset.
  const stakeFor = () => quickBuy.amountUsd || 25;
  const prepUsd = stakeFor();

  async function buy(s: "YES" | "NO", usd: number) {
    const outcomeId = s === "YES" ? m.outcomes.yes : m.outcomes.no;
    setBusy(true);
    setConfirm(null);
    try {
      const res = await fetch("/api/prediction-markets/bet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId: m.id, outcomeId, stakeUsdc: Math.max(1, Math.round(usd)) }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string; bet?: { priceAtBet: number } };
      if (!res.ok) {
        say(res.status === 401 ? "Sign in to bet." : j.message ?? `Couldn't place that bet (${j.error ?? res.status}).`);
        return;
      }
      say(`Bought ${s} for $${Math.round(usd)} @ ${j.bet ? fmtOdds(j.bet.priceAtBet) : fmtOdds(s === "YES" ? yes : no)}`);
      onChanged?.();
    } catch {
      say("Couldn't reach Sigma. Try again.");
    } finally {
      setBusy(false);
    }
  }
  // Tap: quick-trade on → fire at that stake; off → compact confirm.
  function tap(s: "YES" | "NO") {
    if (busy) return;
    if (quickBuy.on) {
      void buy(s, stakeFor());
    } else {
      setConfirm({ side: s, stake: stakeFor() });
    }
  }

  async function shareToFeed() {
    setMenu(false);
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: null, quotedMarketId: m.id, media: [] }),
      });
      say(res.ok ? "Shared to your timeline." : res.status === 401 ? "Sign in to share." : "Couldn't share that market right now.");
      if (res.ok) onChanged?.();
    } catch {
      say("Couldn't reach Sigma. Try again.");
    }
  }
  function pinToRoom() {
    setMenu(false);
    if (!pinned.available) {
      say("Open a token's live Trading View to pin a market there.");
      return;
    }
    pinned.pin({
      id: `predictionMarket:${m.id}`,
      kind: "predictionMarket",
      label: m.question,
      sublabel: `${fmtOdds(yes)} YES · pool $${Math.round(m.poolUsdc).toLocaleString()}`,
      data: m,
    });
    say("Pinned to the room.");
  }

  const tokenLabel = m.token ? `$${m.token.ticker}` : `${m.tokenMint.slice(0, 6)}…`;

  return (
    <div className="rounded-xl border border-[#232723] bg-[#0f120f] p-3" data-testid={`${testIdPrefix}-market`}>
      <div className="flex items-start gap-2.5">
        <Avatar src={m.poster.avatarUrl} alt="" size={32} className="!rounded-lg shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-bold leading-snug text-white">{m.question}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-[#8b938b]">
            {showToken && (
              <>
                <Link
                  href={thesisMarketTokenHref(m)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#2b4a36] bg-[#12281a] px-1.5 py-px font-bold text-[#4ade80] hover:bg-[#16331f]"
                  data-testid={`${testIdPrefix}-token`}
                >
                  {tokenLabel}
                </Link>
                <span>·</span>
              </>
            )}
            <span className="font-semibold text-[#c9d1c9]">@{m.poster.username}</span>
            {m.opening && (
              <>
                <span>·</span>
                <span>
                  opened{" "}
                  <span className={cn("font-bold", m.opening.side === "YES" ? "text-[#4ade80]" : "text-[#fb7185]")}>{m.opening.side}</span>{" "}
                  with ${Math.round(m.opening.stakeUsdc)}
                </span>
              </>
            )}
            <span>·</span>
            <span>pool ${Math.round(m.poolUsdc).toLocaleString()}</span>
            <span>·</span>
            <span>{m.betCount} {m.betCount === 1 ? "bet" : "bets"}</span>
          </div>
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenu((v) => !v)}
            aria-label="Share this thesis market"
            aria-haspopup="menu"
            aria-expanded={menu}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#8b938b] transition hover:bg-white/[0.06] hover:text-white"
            data-testid={`${testIdPrefix}-menu`}
          >
            <MoreHorizontal size={15} />
          </button>
          {menu && (
            <>
              <button type="button" aria-label="Close menu" tabIndex={-1} onClick={() => setMenu(false)} className="fixed inset-0 z-20 cursor-default" />
              <div role="menu" className="absolute right-0 top-8 z-30 w-[190px] overflow-hidden rounded-xl border border-[#2a2f2a] bg-[#151815] p-1 shadow-[0_18px_44px_-12px_rgba(0,0,0,0.85)]">
                <button type="button" role="menuitem" onClick={() => void shareToFeed()} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#c9d1c9] transition hover:bg-white/[0.06] hover:text-white">
                  <Share size={14} className="text-[#8b938b]" /> Share to feed
                </button>
                <button type="button" role="menuitem" onClick={pinToRoom} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#c9d1c9] transition hover:bg-white/[0.06] hover:text-white">
                  <Pin size={14} className="text-[#8b938b]" /> Pin to live room
                </button>
                <Link href={thesisMarketTokenHref(m)} role="menuitem" onClick={() => setMenu(false)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#c9d1c9] transition hover:bg-white/[0.06] hover:text-white">
                  <ExternalLink size={14} className="text-[#8b938b]" /> Open {tokenLabel}
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        {(["YES", "NO"] as const).map((sd) => {
          const price = sd === "YES" ? yes : no;
          return (
            <button
              key={sd}
              type="button"
              onMouseEnter={() => setPrep(sd)}
              onMouseLeave={() => setPrep((p) => (p === sd ? null : p))}
              onFocus={() => setPrep(sd)}
              onBlur={() => setPrep((p) => (p === sd ? null : p))}
              onClick={() => tap(sd)}
              disabled={busy}
              data-testid={`${testIdPrefix}-${sd.toLowerCase()}`}
              className={cn(
                "flex h-10 items-center justify-between rounded-lg px-3 text-[12.5px] font-extrabold transition active:scale-[0.98] disabled:opacity-60",
                sd === "YES"
                  ? "bg-green-500/[0.16] text-green-300 hover:bg-green-500/[0.26]"
                  : "bg-rose-500/[0.14] text-rose-300 hover:bg-rose-500/[0.24]",
                prep === sd && "ring-1 ring-inset ring-white/25"
              )}
            >
              <span>{sd}</span>
              <span className="tabular-nums">
                {prep === sd ? `Buy $${Math.round(prepUsd)} @ ${fmtOdds(price)}${quickBuy.on ? " ⚡" : ""}` : fmtOdds(price)}
              </span>
            </button>
          );
        })}
      </div>
      {confirm && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#2a2f2a] bg-[#151815] px-3 py-2" data-testid={`${testIdPrefix}-confirm`}>
          <span className="text-[12px] text-[#c9d1c9]">
            Buy <span className={cn("font-bold", confirm.side === "YES" ? "text-[#4ade80]" : "text-[#fb7185]")}>{confirm.side}</span> for
          </span>
          <span className="inline-flex items-center rounded-lg border border-[#2a2f2a] bg-[#0f120f] px-2 text-[12px] font-bold text-white">
            $
            <input
              type="number"
              min={1}
              max={10000}
              value={confirm.stake}
              onChange={(e) => setConfirm({ ...confirm, stake: Math.max(1, Math.min(10000, Number(e.target.value) || 1)) })}
              className="w-16 bg-transparent py-1 text-right tabular-nums text-white focus:outline-none"
              aria-label="Stake in USD"
            />
          </span>
          <span className="text-[11.5px] text-[#8b938b]">@ {fmtOdds(confirm.side === "YES" ? yes : no)}</span>
          <button type="button" onClick={() => setConfirm(null)} className="ml-auto h-7 rounded-lg px-2.5 text-[12px] font-bold text-[#8b938b] transition hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void buy(confirm.side, confirm.stake)}
            className="h-7 rounded-lg bg-[#4ade80] px-3 text-[12px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
            data-testid={`${testIdPrefix}-confirm-buy`}
          >
            Confirm
          </button>
        </div>
      )}
      {m.mine && (m.mine.yesUsdc > 0 || m.mine.noUsdc > 0) && (
        <p className="mt-1.5 text-[11px] text-[#8b938b]">
          You hold{m.mine.yesUsdc > 0 ? ` $${Math.round(m.mine.yesUsdc)} YES` : ""}{m.mine.yesUsdc > 0 && m.mine.noUsdc > 0 ? " and" : ""}{m.mine.noUsdc > 0 ? ` $${Math.round(m.mine.noUsdc)} NO` : ""}.
        </p>
      )}
      {note && (
        <p role="status" className="mt-1.5 text-[11.5px] text-[#c9d1c9]">
          {note}
        </p>
      )}
    </div>
  );
}
