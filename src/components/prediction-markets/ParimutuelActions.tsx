"use client";

// ParimutuelClaimButton + ParimutuelResolveControl — the settle side of the V3
// parimutuel flow.
//
//   • ParimutuelClaimButton: shown on resolved/voided markets. Reads the
//     connected wallet's on-chain Position(s); if there's a claimable
//     win (winning side) or refund (voided), shows a wallet-signed claim CTA
//     with the payout estimate.
//   • ParimutuelResolveControl: creator-only. On a HOST market past its close
//     time, lets the resolver declare YES / NO on-chain.
//
// Both sign through useEscrow (the Privy wallet path) and record the result to
// the DB so the card mapper reflects it. No funds move without a signature.

import { useCallback, useEffect, useState } from "react";
import { Gavel, Loader2, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEscrow } from "@/lib/escrow/useEscrow";
import { postEscrowMirror } from "@/lib/escrow/mirrorBet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  computeOdds,
  formatAmountUsd,
  toTokens,
  type PredictionCurrency,
} from "@/lib/parimutuel";
import {
  MarketStatus,
  Resolution,
  type PositionAccount,
} from "@/lib/escrow/programs";

type Side = "YES" | "NO";

/* ── Claim ──────────────────────────────────────────────────────────────── */

export function ParimutuelClaimButton({
  escrowAddress,
  currency,
  winningSide,
  voided,
  poolYesRaw,
  poolNoRaw,
  totalFeeBps,
  onClaimed,
  className,
}: {
  escrowAddress: string;
  currency: PredictionCurrency;
  winningSide?: "YES" | "NO" | null;
  voided?: boolean;
  poolYesRaw?: string | number | null;
  poolNoRaw?: string | number | null;
  totalFeeBps?: number;
  onClaimed?: () => void;
  className?: string;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: actSolUsd } = useSolUsd();
  const escrow = useEscrow();
  const [positions, setPositions] = useState<{
    yes: PositionAccount | null;
    no: PositionAccount | null;
  } | null>(null);
  const [busy, setBusy] = useState<Side | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claimedSides, setClaimedSides] = useState<Set<Side>>(new Set());

  useEffect(() => {
    let alive = true;
    if (!escrow.walletAddress) return;
    escrow
      .fetchPositions(escrowAddress)
      .then((p) => alive && setPositions(p))
      .catch(() => alive && setPositions({ yes: null, no: null }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escrowAddress, escrow.walletAddress]);

  const odds = computeOdds(poolYesRaw, poolNoRaw, totalFeeBps ?? undefined);

  // Which sides can this wallet claim?
  const claimable: Array<{ side: Side; payout: number }> = [];
  for (const side of ["YES", "NO"] as Side[]) {
    const pos = side === "YES" ? positions?.yes : positions?.no;
    if (!pos || pos.amount <= 0n || pos.claimed || claimedSides.has(side)) continue;
    if (voided) {
      claimable.push({ side, payout: toTokens(pos.amount, currency) });
    } else if (winningSide === side) {
      const mult = side === "YES" ? odds.yesMultiple : odds.noMultiple;
      claimable.push({
        side,
        payout: toTokens(pos.amount, currency) * (mult ?? 1),
      });
    }
  }

  if (!escrow.walletAddress || positions === null) return null;
  if (claimable.length === 0) {
    // Resolved but this wallet has nothing to claim (lost / never bet / already
    // claimed) — render nothing so the card stays clean.
    return null;
  }

  async function doClaim(side: Side) {
    if (busy) return;
    setBusy(side);
    setError(null);
    try {
      const signature = await escrow.claim({
        marketPda: escrowAddress,
        side,
        currency,
        refund: !!voided,
      });
      // Best-effort: the on-chain claim already settled, so this must not
      // throw. Retries transient failures, then logs (the route is idempotent
      // — replaying the same POST repairs the payout row).
      await postEscrowMirror("/api/predictions/escrow/claim", {
        escrowAddress,
        side,
        signature,
      });
      setClaimedSides((s) => new Set(s).add(side));
      onClaimed?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Claim failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={cn("space-y-1.5", className)}>
      {claimable.map(({ side, payout }) => (
        <button
          key={side}
          type="button"
          onClick={() => doClaim(side)}
          disabled={busy !== null}
          className={cn(
            "w-full rounded-2xl py-3 text-[14px] font-extrabold tracking-tight inline-flex items-center justify-center gap-2 transition-all duration-200 bg-gradient-to-b text-black border active:scale-[0.985] disabled:opacity-70",
            "from-amber-300 to-amber-400 border-amber-200/60 hover:from-amber-200 hover:to-amber-300"
          )}
          style={{ boxShadow: "0 10px 28px -8px rgba(251,191,36,0.5)" }}
        >
          {busy === side ? (
            <>
              <Loader2 size={15} className="animate-spin" />
              Claiming…
            </>
          ) : (
            <>
              <Trophy size={15} />
              {voided ? "Claim refund" : "Claim winnings"} ·{" "}
              {formatAmountUsd(payout, currency, actSolUsd)}
            </>
          )}
        </button>
      ))}
      {error && (
        <p className="text-[12px] text-red-300 text-center">{error}</p>
      )}
    </div>
  );
}

/* ── Resolve (host) — NEUTERED, DELIBERATELY ────────────────────────────── */

/**
 * This control used to let a market's creator declare the winning side on
 * chain, and that was the bug.
 *
 * On chain, `create_market` sets `market.resolver = creator` and `resolve`
 * takes a caller-supplied `host_outcome`, so for Host and Community markets
 * the creator alone named the winner with nothing at stake: take a large
 * position, resolve your own way, collect the pot minus fees. The two YES
 * won / NO won buttons that used to live here were the front door to it.
 *
 * They are gone. Resolution now runs through propose → challenge → arbitrate
 * (see lib/predictions/oracle), where an outcome is proposed with a source, a
 * window opens, and anyone can challenge it against a bond.
 *
 * The COMPONENT stays — two surfaces mount it, and deleting it would be a
 * wider change than the fix needs. It renders nothing for every market that
 * can exist today: host markets can no longer be created (the mirror route
 * and the page layout both refuse them), so no market reaches the branch
 * below. It is kept as a signpost for a legacy host market rather than
 * silently rendering null, which would look like a missing feature instead of
 * a closed one.
 *
 * ⚠️ DO NOT "RESTORE" THE BUTTONS. Direct host resolution cannot be made safe
 * from the app layer: the creator holds the resolver key and can send
 * `resolve` straight to the program. Closing it properly is a program change
 * — stop making the creator the resolver, or gate `resolve` behind the
 * proposal window — and that needs a redeploy.
 */
export function ParimutuelResolveControl({
  escrowAddress,
  className,
}: {
  escrowAddress: string;
  /** Retained so both call sites keep compiling; the rail passes the market's
   *  escrow currency and nothing here spends it any more. */
  currency?: PredictionCurrency;
  onResolved?: () => void;
  className?: string;
}) {
  const escrow = useEscrow();
  const [legacyHost, setLegacyHost] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!escrow.walletAddress) return;
    escrow
      .fetchMarketByPda(escrowAddress)
      .then((m) => {
        if (!alive || !m) return;
        const isHost = m.resolution !== Resolution.PRICE_PYTH;
        const open = m.status === MarketStatus.OPEN;
        const isResolver = m.resolver.toBase58() === escrow.walletAddress;
        setLegacyHost(isHost && open && isResolver);
      })
      .catch(() => alive && setLegacyHost(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escrowAddress, escrow.walletAddress]);

  if (!legacyHost) return null;

  return (
    <div
      className={cn(
        "rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3 space-y-1.5",
        className
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
        <Gavel size={13} />
        Resolution moved
      </div>
      <p className="text-[12px] leading-relaxed text-ink-300">
        Hosts no longer declare their own market&rsquo;s outcome. An outcome is proposed
        with its source, a challenge window opens, and anyone can dispute the call
        against a bond before it settles.
      </p>
    </div>
  );
}
