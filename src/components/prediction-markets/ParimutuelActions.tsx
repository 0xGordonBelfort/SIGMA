"use client";

// ParimutuelClaimButton + ParimutuelSettlementControl — the settle side of the
// V3 parimutuel flow.
//
//   • ParimutuelClaimButton: shown on resolved/voided markets. Reads the
//     connected wallet's on-chain Position(s); if there's a claimable
//     win (winning side) or refund (voided), shows a wallet-signed claim CTA
//     with the payout estimate.
//   • ParimutuelSettlementControl: the UMA-style OPTIMISTIC ORACLE surface for
//     HOST/COMMUNITY markets. The creator has NO special authority any more:
//
//        Open --propose(YES|NO), 0.05 SOL bond--> Proposed
//        Proposed --4h challenge window elapses--> finalize --> Resolved
//        Proposed --dispute (matching bond)--> Disputed --adjudicate--> Resolved|Voided
//
//     propose / dispute / finalize are PERMISSIONLESS — any connected wallet.
//     Only `adjudicate` is authority-gated, and only after a bonded challenge.
//     PRICE_PYTH markets never appear here: they settle from the oracle read.
//
// Both sign through useEscrow (the Privy wallet path), and every transition is
// recorded to the DB so the card mapper reflects it. The two classes of mirror
// are NOT treated alike — see `run` below: a terminal one that fails strands
// real money, a proposal one that fails is cosmetic. No funds move without a
// signature.

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  Clock,
  Gavel,
  Loader2,
  ShieldAlert,
  Trophy,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useEscrow } from "@/lib/escrow/useEscrow";
import {
  computeOdds,
  formatAmount,
  toTokens,
  type PredictionCurrency,
} from "@/lib/parimutuel";
import {
  CHALLENGE_WINDOW_SECS,
  MarketStatus,
  PROPOSAL_BOND_LAMPORTS,
  Resolution,
  WinningSide,
  type PositionAccount,
} from "@/lib/escrow/programs";
import { shortenWalletAddress } from "@/lib/wallet/connectWallet";

type Side = "YES" | "NO";

/* ── Mirror ─────────────────────────────────────────────────────────────── */

// Records an already-landed on-chain settle action in the DB. Same contract as
// mirrorEscrowBet (src/lib/escrow/mirrorBet.ts): by the time this runs the
// wallet-signed leg has ALREADY executed, so a failed mirror can never pass
// silently — the chain would read resolved/claimed while the DB (which drives
// the claim CTA) still reads open, stranding everyone's winnings.
//
// Transient failures — network, and 5xx including the 502
// VERIFICATION_UNAVAILABLE the routes return when the RPC is unreachable — are
// retried with a short backoff. Deterministic 4xx rejections are not: the
// identical request won't get a different answer.
const MIRROR_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_200;

/** Throws with a SHORT failure detail; call sites compose the user copy. */
async function mirrorEscrowSettle(
  path: string,
  payload: Record<string, unknown>
): Promise<void> {
  let lastDetail = "network error";
  for (let attempt = 0; attempt < MIRROR_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
    }
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      lastDetail = body?.error ?? `HTTP ${res.status}`;
      if (res.status < 500) break;
    } catch {
      lastDetail = "network error";
    }
  }
  throw new Error(lastDetail);
}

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
  const escrow = useEscrow();
  const [positions, setPositions] = useState<{
    yes: PositionAccount | null;
    no: PositionAccount | null;
  } | null>(null);
  const [busy, setBusy] = useState<Side | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claimedSides, setClaimedSides] = useState<Set<Side>>(new Set());
  // A claim whose on-chain leg landed but whose DB mirror failed. Held so the
  // SAME button re-runs only the sync — re-signing would bounce on-chain (the
  // Position is already marked claimed) and read as a failed payout.
  const [pendingSync, setPendingSync] = useState<{
    side: Side;
    signature: string;
  } | null>(null);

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
      // Re-press after a failed mirror retries the SYNC ONLY — the payout is
      // already on-chain and paid.
      const signature =
        pendingSync?.side === side
          ? pendingSync.signature
          : await escrow.claim({
              marketPda: escrowAddress,
              side,
              currency,
              refund: !!voided,
            });
      try {
        await mirrorEscrowSettle("/api/predictions/escrow/claim", {
          escrowAddress,
          side,
          signature,
        });
      } catch (mirrorErr) {
        // Never imply the payout failed — it didn't. Leave the button up as the
        // retry affordance instead of flipping to the claimed state.
        setPendingSync({ side, signature });
        setError(
          `Paid out on-chain — Sigma couldn't record it (${
            mirrorErr instanceof Error ? mirrorErr.message : "sync failed"
          }). Press again to retry the sync.`
        );
        return;
      }
      setPendingSync(null);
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
              {formatAmount(payout, currency)}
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

/* ── Optimistic oracle (propose → challenge → finalize / adjudicate) ─────── */

/** The bond, as copy. Derived from the program constant so the number in the
 *  warnings can never drift from what the wallet is actually asked to post. */
const BOND_LABEL = `${PROPOSAL_BOND_LAMPORTS / 1_000_000_000} SOL`;
/** "4h" in the copy, derived the same way. */
const WINDOW_LABEL = `${CHALLENGE_WINDOW_SECS / 3_600}h`;
const CHALLENGE_WINDOW_MS = CHALLENGE_WINDOW_SECS * 1_000;

/** One route mirrors every oracle transition. It branches on the chain status
 *  it re-reads from the Market PDA — propose/dispute/finalize/adjudicate all
 *  post the same `{ escrowAddress, signature }` and let it decide. */
const SETTLE_MIRROR_PATH = "/api/predictions/escrow/resolve";

/** Which action a button is running / holds a failed mirror for. */
type OracleAction =
  | "propose:YES"
  | "propose:NO"
  | "dispute"
  | "finalize"
  | "adjudicate:YES"
  | "adjudicate:NO"
  | "adjudicate:VOID";

function formatCountdown(msLeft: number): string {
  const total = Math.max(0, Math.floor(msLeft / 1_000));
  const h = Math.floor(total / 3_600);
  const m = Math.floor((total % 3_600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/**
 * Milliseconds left until `deadlineMs`, ticking once a second.
 *
 * ONE interval, cleared on unmount, on a deadline change, AND the moment it
 * reaches zero — a settled market must not leave a timer running behind every
 * card in the feed. `null` means "nothing to count" and starts no timer at all,
 * which is the case for every market that isn't mid-challenge-window.
 */
function useCountdown(deadlineMs: number | null): number {
  const [msLeft, setMsLeft] = useState(() =>
    deadlineMs == null ? 0 : Math.max(0, deadlineMs - Date.now())
  );
  useEffect(() => {
    if (deadlineMs == null) {
      setMsLeft(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, deadlineMs - Date.now());
      setMsLeft(left);
      return left;
    };
    if (tick() <= 0) return;
    const iv = setInterval(() => {
      if (tick() <= 0) clearInterval(iv);
    }, 1_000);
    return () => clearInterval(iv);
  }, [deadlineMs]);
  return msLeft;
}

function sideOf(winning: number): Side | null {
  if (winning === WinningSide.YES) return "YES";
  if (winning === WinningSide.NO) return "NO";
  return null;
}

/* Shared button skins — byte-identical to the pair the old resolve control
   shipped, so this panel reads as the same component it replaced. */
const BTN_BASE =
  "h-10 rounded-xl text-[13px] font-extrabold uppercase tracking-wider transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5";
const BTN_YES = `${BTN_BASE} bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30`;
const BTN_NO = `${BTN_BASE} bg-rose-500/20 border border-rose-400/50 text-rose-200 hover:bg-rose-500/30`;
const BTN_AMBER = `${BTN_BASE} bg-amber-500/20 border border-amber-400/50 text-amber-100 hover:bg-amber-500/30`;
const BTN_NEUTRAL = `${BTN_BASE} bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white`;
const PANEL_NOTE = "text-[11px] leading-snug text-amber-100/75";

/**
 * The settlement surface for an on-chain parimutuel market. Renders exactly one
 * of four states, all derived from the Market PDA (never from the DB mirror,
 * which lags every one of these transitions):
 *
 *   OPEN + past resolvesAt → PROPOSE   (any wallet, posts the bond)
 *   PROPOSED + window open → CHALLENGE (countdown + Dispute, any wallet)
 *   PROPOSED + window shut → FINALIZE  (permissionless crank, any wallet)
 *   DISPUTED               → REVIEW    (adjudicate only if we're the authority)
 *
 * Anything else — still-running markets, PRICE_PYTH markets, and RESOLVED /
 * VOIDED ones (ParimutuelClaimButton takes over there) — renders nothing.
 */
export function ParimutuelSettlementControl({
  escrowAddress,
  currency,
  onResolved,
  className,
}: {
  escrowAddress: string;
  currency: PredictionCurrency;
  /** Fired after a transition that SETTLES the market (finalize / adjudicate)
   *  has both landed on-chain and been mirrored. */
  onResolved?: () => void;
  className?: string;
}) {
  const escrow = useEscrow();
  // `undefined` = still loading, `null` = no such market / read failed.
  const [market, setMarket] = useState<
    Awaited<ReturnType<typeof escrow.fetchMarketByPda>> | undefined
  >(undefined);
  /** Config authority, read ONLY for disputed markets — it is the one state
   *  where a platform key can act, so it is the only state worth an extra RPC
   *  round-trip on every card that mounts this. */
  const [authority, setAuthority] = useState<string | null>(null);
  const [busy, setBusy] = useState<OracleAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // A soft-mirror failure: the on-chain action landed and the panel has already
  // moved on, only the DB copy other surfaces read is briefly behind. Kept
  // separate from `error` so it can be said quietly — see `run`.
  const [notice, setNotice] = useState<{ text: string; detail: string } | null>(
    null
  );
  // An action whose on-chain leg landed but whose DB mirror failed. Held so the
  // SAME button re-runs only the sync — re-signing would bounce on-chain (the
  // market has already left the status that instruction requires) and read to
  // the user as a failed settlement. Blocking mirrors only.
  const [pendingSync, setPendingSync] = useState<{
    action: OracleAction;
    signature: string;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    setMarket(undefined);
    // Deliberately NOT gated on a connected wallet: the challenge window is
    // information every viewer needs (it's the window in which anyone can stop
    // a false assertion), and hiding it from logged-out readers is exactly how
    // an optimistic oracle goes unwatched. The action buttons are still
    // wallet-gated below.
    escrow
      .fetchMarketByPda(escrowAddress)
      .then(async (m) => {
        if (!alive) return;
        setMarket(m);
        if (m && m.status === MarketStatus.DISPUTED) {
          const cfg = await escrow.fetchConfig().catch(() => null);
          if (alive) setAuthority(cfg ? cfg.authority.toBase58() : null);
        }
      })
      .catch(() => alive && setMarket(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escrowAddress, escrow.walletAddress, reloadKey]);

  // Hooks must run before any early return — a market that isn't PROPOSED
  // passes null and starts no timer.
  const deadlineMs =
    market && market.status === MarketStatus.PROPOSED
      ? Number(market.proposedAt) * 1_000 + CHALLENGE_WINDOW_MS
      : null;
  const msLeft = useCountdown(deadlineMs);

  const wallet = escrow.walletAddress;
  const proposedSide = market ? sideOf(market.proposedSide) : null;

  let phase: "propose" | "challenge" | "finalize" | "disputed" | null = null;
  if (market && market.resolution !== Resolution.PRICE_PYTH) {
    // PRICE_PYTH markets are excluded on purpose: `resolve` reads the winner
    // from the oracle account, so there is nothing for a human to assert.
    if (
      market.status === MarketStatus.OPEN &&
      Math.floor(Date.now() / 1_000) >= Number(market.resolvesAt)
    ) {
      phase = "propose";
    } else if (market.status === MarketStatus.PROPOSED) {
      phase = msLeft > 0 ? "challenge" : "finalize";
    } else if (market.status === MarketStatus.DISPUTED) {
      phase = "disputed";
    }
  }
  if (!phase) return null;

  /** Runs `sign`, then the DB mirror, under the "the chain already moved —
   *  never imply it didn't" contract the claim button uses. */
  async function run(
    action: OracleAction,
    sign: () => Promise<string>,
    opts: {
      /** How a failed mirror is handled — the difference is what it costs:
       *
       *  "blocking" (finalize / adjudicate) — TERMINAL. The claim CTA reads the
       *    DB, so a row left unsettled strands every winner's payout. Hold the
       *    panel as the retry affordance and say so loudly.
       *  "soft" (propose / dispute) — NON-terminal. This panel reads the Market
       *    PDA, so the acting user is correct either way; the mirror only stops
       *    OTHER surfaces (feed cards, a reloaded rail) lagging up to a cron
       *    tick. The resolver cron repairs the row on its own, so a failure is
       *    cosmetic: advance regardless and mention it quietly. */
      mirror: "blocking" | "soft";
      /** Verb for the "landed on-chain, sync failed" copy. */
      landedCopy: string;
      settles: boolean;
    }
  ) {
    if (busy) return;
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      // Re-press after a failed BLOCKING mirror retries the SYNC ONLY.
      const signature =
        pendingSync?.action === action ? pendingSync.signature : await sign();

      if (opts.mirror === "blocking") {
        try {
          // The route re-reads the Market PDA and mirrors status / winner /
          // fees from it, so no outcome is trusted from this body.
          await mirrorEscrowSettle(SETTLE_MIRROR_PATH, {
            escrowAddress,
            signature,
          });
        } catch (mirrorErr) {
          // Do NOT advance the panel: hiding this control while the DB still
          // reads unresolved STRANDS the market — the claim CTA reads the DB,
          // so nobody could collect. Stay mounted as the retry affordance.
          setPendingSync({ action, signature });
          setError(
            `${opts.landedCopy} on-chain — Sigma couldn't record it (${
              mirrorErr instanceof Error ? mirrorErr.message : "sync failed"
            }). Press the same button again to retry the sync.`
          );
          return;
        }
      }

      setPendingSync(null);
      // Re-read the chain so the panel advances to the next state (propose →
      // challenge window, dispute → under review) instead of guessing.
      setReloadKey((k) => k + 1);
      if (opts.settles) onResolved?.();

      if (opts.mirror === "soft") {
        // Deliberately NOT awaited into the failure path, and fired only after
        // the panel has already advanced: nothing here may block or revert a
        // transition the chain has accepted. The retry/backoff still applies —
        // this is the same bounded mirror, just not something the user has to
        // act on when it loses.
        void mirrorEscrowSettle(SETTLE_MIRROR_PATH, {
          escrowAddress,
          signature,
        }).catch((mirrorErr) =>
          setNotice({
            text: `${opts.landedCopy} on-chain — the rest of Sigma may take a few minutes to catch up.`,
            detail:
              mirrorErr instanceof Error ? mirrorErr.message : "sync failed",
          })
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Transaction failed.");
    } finally {
      setBusy(null);
    }
  }

  // propose + dispute mirror SOFTLY. The route branches on all five chain
  // statuses now, so PROPOSED/DISPUTED land in their own DB statuses with the
  // proposal columns populated instead of being mistaken for a settlement. It
  // still isn't load-bearing for the acting user — this panel reads the PDA —
  // so its only job is keeping feed cards and a reloaded rail from lagging a
  // cron tick behind the chain.
  const doPropose = (side: Side) =>
    run(
      side === "YES" ? "propose:YES" : "propose:NO",
      () => escrow.propose({ marketPda: escrowAddress, outcome: side }),
      { mirror: "soft", landedCopy: "Proposed", settles: false }
    );
  const doDispute = () =>
    run("dispute", () => escrow.dispute({ marketPda: escrowAddress }), {
      mirror: "soft",
      landedCopy: "Disputed",
      settles: false,
    });
  const doFinalize = () =>
    run(
      "finalize",
      () => escrow.finalize({ marketPda: escrowAddress, currency }),
      { mirror: "blocking", landedCopy: "Finalized", settles: true }
    );
  const doAdjudicate = (outcome: Side | null) =>
    run(
      outcome === "YES"
        ? "adjudicate:YES"
        : outcome === "NO"
          ? "adjudicate:NO"
          : "adjudicate:VOID",
      () =>
        escrow.adjudicate({
          marketPda: escrowAddress,
          currency,
          // Omitted (not null) = void the market and return both bonds.
          ...(outcome ? { outcome } : {}),
        }),
      { mirror: "blocking", landedCopy: "Settled", settles: true }
    );

  const connected = !!wallet;
  const spin = (action: OracleAction, icon: React.ReactNode) =>
    busy === action ? <Loader2 size={13} className="animate-spin" /> : icon;

  return (
    <div
      className={cn(
        "rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3 space-y-2",
        className
      )}
    >
      {/* ── 1. Propose ─────────────────────────────────────────────────── */}
      {phase === "propose" && (
        <>
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
            <Gavel size={13} />
            Propose the outcome
          </div>
          <p className={PANEL_NOTE}>
            Betting is closed and anyone can settle this market — you don&apos;t
            have to be the host. Proposing posts a {BOND_LABEL} bond from your
            wallet: you get it back when the outcome finalizes, and forfeit it to
            the challenger if your assertion is successfully disputed. If nobody
            disputes within {WINDOW_LABEL}, the outcome you propose is the one
            that pays out.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => doPropose("YES")}
              disabled={busy !== null || !connected}
              className={BTN_YES}
            >
              {spin("propose:YES", <Check size={13} />)}
              Propose YES
            </button>
            <button
              type="button"
              onClick={() => doPropose("NO")}
              disabled={busy !== null || !connected}
              className={BTN_NO}
            >
              {spin("propose:NO", <Check size={13} />)}
              Propose NO
            </button>
          </div>
          {!connected && (
            <p className={PANEL_NOTE}>
              Connect a wallet to propose — the bond is posted by the signer.
            </p>
          )}
        </>
      )}

      {/* ── 2. Challenge window ────────────────────────────────────────── */}
      {phase === "challenge" && (
        <>
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
            <Clock size={13} />
            Challenge window open
          </div>
          <p className="text-[11px] text-amber-100/75">
            Proposed{" "}
            <span
              className={cn(
                "font-extrabold uppercase tracking-wider",
                proposedSide === "NO" ? "text-rose-300" : "text-emerald-300"
              )}
            >
              {proposedSide ?? "—"}
            </span>{" "}
            by{" "}
            <span className="font-bold text-white">
              {market && wallet && market.proposer.toBase58() === wallet
                ? "you"
                : market
                  ? shortenWalletAddress(market.proposer.toBase58())
                  : "—"}
            </span>
          </p>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-amber-100/75">Finalizes automatically in</span>
            <span className="font-extrabold tabular-nums text-white">
              {formatCountdown(msLeft)}
            </span>
          </div>
          <p className={PANEL_NOTE}>
            If nobody disputes, this outcome settles as proposed and the proposer
            gets their bond back. Anyone can dispute: it posts a matching{" "}
            {BOND_LABEL} bond and sends the market to Sigma for review — both
            bonds go to whichever side turns out to be right, so a wrong dispute
            costs you yours.
          </p>
          <button
            type="button"
            onClick={doDispute}
            disabled={busy !== null || !connected}
            className={cn(BTN_AMBER, "w-full")}
          >
            {spin("dispute", <AlertTriangle size={13} />)}
            Dispute · {BOND_LABEL} bond
          </button>
          {!connected && (
            <p className={PANEL_NOTE}>
              Connect a wallet to dispute — the bond is posted by the signer.
            </p>
          )}
        </>
      )}

      {/* ── 3. Awaiting finalization ───────────────────────────────────── */}
      {phase === "finalize" && (
        <>
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
            <Gavel size={13} />
            Awaiting finalization
          </div>
          <p className={PANEL_NOTE}>
            The {WINDOW_LABEL} challenge window closed with no dispute, so{" "}
            <span
              className={cn(
                "font-extrabold uppercase tracking-wider",
                proposedSide === "NO" ? "text-rose-300" : "text-emerald-300"
              )}
            >
              {proposedSide ?? "the proposed outcome"}
            </span>{" "}
            stands. Finalizing is permissionless — Sigma&apos;s cron normally
            does it, and any wallet can do it now. It returns the proposer&apos;s
            bond and unlocks claims. No bond is required to finalize.
          </p>
          <button
            type="button"
            onClick={doFinalize}
            disabled={busy !== null || !connected}
            className={cn(BTN_AMBER, "w-full")}
          >
            {spin("finalize", <Check size={13} />)}
            Finalize{proposedSide ? ` · ${proposedSide} wins` : ""}
          </button>
          {!connected && (
            <p className={PANEL_NOTE}>
              Connect a wallet to finalize, or wait for the cron to sweep it up.
            </p>
          )}
        </>
      )}

      {/* ── 4. Disputed ────────────────────────────────────────────────── */}
      {phase === "disputed" && (
        <>
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
            <ShieldAlert size={13} />
            Disputed · under review
          </div>
          <p className={PANEL_NOTE}>
            The proposed outcome (
            <span
              className={cn(
                "font-extrabold uppercase tracking-wider",
                proposedSide === "NO" ? "text-rose-300" : "text-emerald-300"
              )}
            >
              {proposedSide ?? "—"}
            </span>
            ) was challenged with a matching {BOND_LABEL} bond, so Sigma now
            rules on it — the only case where the platform decides an outcome.
            Both bonds go to whichever side is right. Nothing to do here: claims
            unlock once it&apos;s settled.
          </p>
          {/* Ordinary users get NO action. The adjudicate arm renders only when
              the connected wallet IS the on-chain Config authority — the
              program rejects anyone else, so showing it would be a lie. */}
          {connected && authority && wallet === authority && (
            <>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-200 pt-1">
                <Gavel size={13} />
                Adjudicate (config authority)
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => doAdjudicate("YES")}
                  disabled={busy !== null}
                  className={BTN_YES}
                >
                  {spin("adjudicate:YES", <Check size={13} />)}
                  YES won
                </button>
                <button
                  type="button"
                  onClick={() => doAdjudicate("NO")}
                  disabled={busy !== null}
                  className={BTN_NO}
                >
                  {spin("adjudicate:NO", <Check size={13} />)}
                  NO won
                </button>
              </div>
              <button
                type="button"
                onClick={() => doAdjudicate(null)}
                disabled={busy !== null}
                className={cn(BTN_NEUTRAL, "w-full")}
              >
                {spin("adjudicate:VOID", <Ban size={13} />)}
                Void · refund everyone
              </button>
              <p className={PANEL_NOTE}>
                YES / NO awards both bonds to whichever party was right. Void
                refunds every stake and returns both bonds intact — the honest
                answer when the question itself can&apos;t be settled.
              </p>
            </>
          )}
        </>
      )}

      {/* Soft-mirror miss. Muted, not red, and carries no call to action: the
          transaction landed, the panel already moved on, and the resolver cron
          repairs the row without the user doing anything. The raw reason rides
          along in the tooltip so it stays debuggable without being shouted. */}
      {notice && (
        <p
          className="text-[11px] leading-snug text-amber-100/55 text-center"
          title={notice.detail}
        >
          {notice.text}
        </p>
      )}
      {error && <p className="text-[12px] text-red-300 text-center">{error}</p>}
    </div>
  );
}

/** Back-compat alias. The old creator-only "Resolve market (you're the host)"
 *  control is GONE — the creator has no special authority under the optimistic
 *  oracle — but call sites still importing the old name get the new surface
 *  rather than a build break. Prefer ParimutuelSettlementControl in new code. */
export const ParimutuelResolveControl = ParimutuelSettlementControl;
