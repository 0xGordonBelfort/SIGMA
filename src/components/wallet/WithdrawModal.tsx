"use client";

// WithdrawModal — real on-chain withdrawal from the Sigma (Privy
// embedded) wallet, opened from the PortfolioPanel "Withdraw" quick
// action (both mounts: nav footer + Sigma Terminal top-right).
//
// Send mechanics — REUSES the exact trade-path plumbing, no new key
// handling or RPC config:
//   • Connection    — same `SOLANA_RPC_URL` + "confirmed" commitment
//                     the useSigma trade hook constructs.
//   • Signer        — `readWindowSigner()`, the window-scoped bridge
//                     published by <SigmaWalletBridge /> (identical to
//                     how buys/sells sign). Key material never touches
//                     this component — we hand Privy an unsigned tx
//                     and get a signed one back.
//   • Confirm       — blockhash + lastValidBlockHeight strategy at
//                     "confirmed", mirroring useSigma's sendInstructions,
//                     so a dropped tx aborts cleanly instead of hanging.
//
// Flow: form (token / recipient / amount) → review (irreversible-action
// confirm step) → sending → success (signature + explorer link) or a
// readable error banner back on the review step. The send button is
// disabled while in flight so a double-click can never double-send, and
// a post-broadcast failure whose outcome we can't prove (confirm
// timeout / dropped websocket) lands in a TERMINAL "unknown" state —
// never a retryable review — so a re-send can't double-spend either.
//
// SOL withdrawals keep a 0.002 SOL buffer out of "Max" so the transfer
// can still pay its own fee (and the account isn't left un-rentable).
// USDC withdrawals move the same devnet/mainnet mint balances.ts reads,
// and idempotently create the recipient's ATA (payer = sender) when it
// doesn't exist yet — sending USDC to a fresh wallet Just Works.
//
// USD-FIRST ENTRY (founder 2026-08-23): the amount field is DOLLARS for
// both assets. USDC draws on the USD ledger so it is 1:1 already; SOL
// converts through the live useSolUsd oracle. Both figures are FROZEN
// when the user clicks "Review" — what the review screen approves is
// byte-for-byte what send()/sendViaLedger() moves, so an oracle tick
// between review and confirm can never change the on-chain amount.
// Oracle down → SOL entry is disabled with a plain notice (never a
// stale or guessed rate on a money path).

import { useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  ArrowUpRight,
  Check,
  ExternalLink,
  Loader2,
  TriangleAlert,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { usdPrecise } from "@/lib/launchpad/usdDisplay";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { useWithdraw } from "@/lib/execution/useWithdraw";
import {
  useLedgerBalance,
  microUsdToDisplay,
  invalidateLedgerBalance,
} from "@/lib/ledger/useLedgerBalance";
import { useLedgerCustody } from "@/lib/ledger/useLedgerCustody";
import {
  CHAINS,
  MONEY_CHAINS,
  isValidAddressFor,
  type SigmaChain,
} from "@/lib/wallets/chains";
import {
  EXPLORER_CLUSTER_PARAM,
  SOLANA_RPC_URL,
  USDC_MINT,
} from "@/lib/solanaConfig";

type WithdrawToken = "SOL" | "USDC";
// "unknown" is the terminal state for a tx whose fate we couldn't
// establish (confirm timed out but the signature may still land) —
// it deliberately has NO retry button, because signing again could
// double-send while the first transfer is still live.
type Step = "form" | "review" | "sending" | "success" | "unknown";

/** SOL kept back from "Max" so the withdrawal can pay its own network
 *  fee (and the sender account isn't drained below rent). */
const SOL_FEE_BUFFER = 0.002;

/** USDC has 6 decimals on every cluster we run on. */
const USDC_DECIMALS = 6;

/** Hard ceiling on how long we'll wait for confirmation before
 *  surfacing a timeout error — belt-and-suspenders on top of the
 *  lastValidBlockHeight bound so the spinner can never spin forever.
 *  NOTE: unlike blockhash expiry, hitting this timeout does NOT mean
 *  the tx is dead — see the catch block in send() for how we avoid
 *  re-arming a retry while the first transfer may still land. */
const CONFIRM_TIMEOUT_MS = 90_000;

/** Conservative floor of SOL a USDC withdrawal needs to pay its own
 *  network fee (~5000 lamports, doubled for headroom). Without it the
 *  send is guaranteed to die at preflight with an unreadable RPC
 *  error, so we gate the review CTA instead. */
const USDC_FEE_FLOOR_SOL = 0.00001;

/** Rent-exempt minimum for an SPL token account — paid by the SENDER
 *  when the recipient's USDC ATA doesn't exist yet and we have to
 *  create it (payer = sender in the instruction below). */
const ATA_RENT_SOL = 0.00204;

function shortSig(sig: string): string {
  return `${sig.slice(0, 8)}…${sig.slice(-8)}`;
}

/** Floor-truncate to `dp` decimals. Used for "Max" and the Available
 *  figure: toFixed/toLocaleString round to NEAREST, which can round a
 *  9-decimal balance UP past the spendable ceiling — the displayed
 *  (or filled) value would then fail its own <= max validation. Any
 *  floored value always satisfies it. */
function floorTo(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.floor(n * f) / f;
}

export function WithdrawModal({
  onClose,
  recipient: initialRecipient,
  recipientLabel,
  initialChain,
}: {
  onClose: () => void;
  /** The chain the withdrawal starts on (the funding sheet's chain row hands
   *  it over). Solana, or absent, starts on SOL as before; any other chain
   *  starts on the stablecoin on that chain, since SOL only leaves Solana. */
  initialChain?: SigmaChain;
  /** Pre-addressed send (the profile's Send button, founder 2026-10-06):
   *  the recipient field starts filled with this wallet. Everything else is
   *  unchanged — the address still runs through the same live validation, so
   *  a bad one is refused here exactly as a pasted one would be, and the
   *  user can still edit or clear it. */
  recipient?: string | null;
  /** Who that address belongs to, for the field's helper line ("@tobimakes").
   *  Display only — the address is what moves the money. */
  recipientLabel?: string | null;
}) {
  const wallet = useSigmaWallet();
  // USD-first: SOL entry converts through the live oracle. USDC is a
  // ledger (dollar) balance and never touches this rate.
  const { price: solUsd } = useSolUsd();

  // Same connection recipe as useSigma's trade path — one per mount,
  // memoized, "confirmed" commitment, centralized RPC URL.
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
    []
  );

  const [token, setToken] = useState<WithdrawToken>(
    initialChain && initialChain !== "solana" && MONEY_CHAINS.includes(initialChain) ? "USDC" : "SOL"
  );
  // ── WHICH CHAIN THE USDC LEAVES ON ──
  // The balance is one unified figure, but a withdrawal spends the stablecoin
  // on ONE chain and rebalancing is not automatic. So the exit has to name a
  // chain — and show what is actually on each, rather than let the user pick
  // blind and be refused. SOL is Solana by definition and ignores this.
  //
  // Only fetched while the USDC tab is selected: it is four RPC round-trips.
  // A chain the picker does not offer (money off there) is never a start.
  const startChain = initialChain && MONEY_CHAINS.includes(initialChain) ? initialChain : "solana";
  const [chain, setChain] = useState<SigmaChain>(startChain);
  const custody = useLedgerCustody(token === "USDC");
  const chainRow = custody.chains?.find((c) => c.chain === chain) ?? null;
  /** The asset genuinely differs per chain — USDG on Robinhood, Binance-Peg on
   *  BNB. Never hardcode "USDC" in the UI. */
  const assetSymbol = chainRow?.assetSymbol ?? "USDC";
  const [recipient, setRecipient] = useState(initialRecipient?.trim() ?? "");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<Step>("form");
  // Frozen at form→review: the USD figure shown AND the exact asset
  // amount the send path will move (SOL resolved at freeze time; USDC
  // is 1:1 so the pair is equal there).
  const [reviewUsd, setReviewUsd] = useState(0);
  const [reviewAssetAmount, setReviewAssetAmount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);

  // ══════════════════════════════════════════════════════════════════════
  //  USDC IS A LEDGER BALANCE. SOL IS A WALLET BALANCE.
  // ══════════════════════════════════════════════════════════════════════
  // `wallet.usdcBalance` is an on-chain read through solanaConfig.ts, which is
  // network-aware and DEFAULTS TO DEVNET — NEXT_PUBLIC_SOLANA_NETWORK=devnet
  // and NEXT_PUBLIC_USDC_MINT is the devnet mint. The ledger is MAINNET. So
  // that read reported 0 for a user holding real money, greying USDC out and
  // making the withdrawal impossible to complete.
  //
  // It is also the wrong QUESTION. A unified USD balance is not one chain's
  // token balance: it is backed by stablecoins across four chains, so the only
  // correct source is the ledger. Reading it here makes this modal
  // chain-agnostic for free — a Base deposit becomes withdrawable the moment it
  // promotes, with no client change.
  //
  // SOL keeps the wallet read, correctly: SOL is not a ledger asset.
  const ledger = useLedgerBalance();
  const ledgerUsd = ledger.balance ? microUsdToDisplay(ledger.balance.available) : 0;
  // While the balance is still loading, ledgerUsd is 0 — so a naive
  // `ledgerUsd > 0` greys USDC out for the first few hundred milliseconds and
  // then flips. That reads as lag, and worse, the amount validation sees
  // maxAmount 0 and says "exceeds balance" for a moment. Treat LOADING as
  // not-yet-known rather than zero, and gate Review on it below.
  // ── AND AN ERROR IS "NOT KNOWN" FOR THE SAME REASON LOADING IS ──
  // The loading half of this trap was already handled; the failure half was
  // not. A 500 (or a stale-session 401, which useLedgerBalance reports as null
  // with error === null and loading === false) left ledgerUsd at 0 PERMANENTLY,
  // so USDC greyed out and the amount validation said "exceeds balance" for a
  // user whose money is simply unread. `ledger.balance == null` covers both
  // shapes without needing the hook to distinguish them.
  const usdcAvailable = ledger.loading || ledger.balance == null || ledgerUsd > 0;

  // Spendable ceiling per token. SOL reserves the fee buffer (floored
  // at 0 for dust balances); USDC can go to zero — the SOL balance
  // pays the fee for an SPL transfer.
  const maxAmount = useMemo(() => {
    if (token === "SOL")
      return Math.max(0, (wallet.solBalance ?? 0) - SOL_FEE_BUFFER);
    // ── CAPPED BY THE CHAIN, NOT THE UNIFIED BALANCE ──
    // You can only take out what is actually on the chain you picked. Offering
    // the full balance here would let the user type an amount the exit cannot
    // honour and be refused after the fact.
    const onChain =
      chainRow?.available != null ? Number(chainRow.available) / 1e6 : null;
    return onChain == null ? ledgerUsd : Math.min(ledgerUsd, onChain);
  }, [token, wallet.solBalance, ledgerUsd, chainRow]);

  // The same ceiling in dollars — what the user actually types against.
  // USDC's ceiling IS dollars already (the ledger's unit). SOL's is
  // null while the oracle hasn't answered: entry is gated, never
  // converted at a guessed rate.
  const maxUsd = useMemo(() => {
    if (token === "USDC") return maxAmount;
    return solUsd != null ? maxAmount * solUsd : null;
  }, [token, maxAmount, solUsd]);

  /** SOL entry needs the live price; USDC is 1:1 dollars. */
  const usdEntryReady = token === "USDC" || solUsd != null;

  // Live recipient validation — base58 decode via new PublicKey, a
  // self-send guard (sending to yourself only burns the fee), and an
  // on-curve check: PDAs and token accounts are valid 32-byte base58
  // but no key can ever sign for them, so SOL sent there is gone for
  // good (a classic mistake is pasting your own USDC ATA — explorers
  // label it "token account" — as the recipient). Standard wallets
  // block this; so do we, for both tokens.
  const recipientError = useMemo((): string | null => {
    const trimmed = recipient.trim();
    if (!trimmed) return null; // untouched — no error yet

    // ── VALIDATE FOR THE CHAIN THE USER PICKED ──
    // A withdrawal on Base wants an 0x address; on Solana, base58. Validating
    // everything as Solana would reject a correct Base address with "Not a
    // valid Solana address", which is how someone ends up pasting an EVM
    // address into a Solana field and losing funds. isValidAddressFor is the
    // same check the server applies.
    const targetChain: SigmaChain = token === "USDC" ? chain : "solana";
    if (targetChain !== "solana") {
      if (!isValidAddressFor(targetChain, trimmed)) {
        return `Not a valid ${CHAINS[targetChain].label} address.`;
      }
      return null;
    }

    let pk: PublicKey;
    try {
      pk = new PublicKey(trimmed);
    } catch {
      return "Not a valid Solana address.";
    }
    if (wallet.address && pk.toBase58() === wallet.address) {
      return "That's this wallet's own address — pick a different recipient.";
    }
    if (!PublicKey.isOnCurve(pk.toBytes())) {
      return "That's a program or token account, not a wallet — funds sent there can't be recovered. Paste the recipient's main wallet address instead.";
    }
    return null;
  }, [recipient, wallet.address, token, chain]);

  const recipientValid = recipient.trim().length > 0 && !recipientError;

  const parsedUsd = useMemo(() => {
    const n = Number(amount);
    return Number.isFinite(n) ? n : NaN;
  }, [amount]);

  // The on-chain asset amount the typed dollars resolve to right now.
  const assetAmount = useMemo(() => {
    if (!Number.isFinite(parsedUsd)) return NaN;
    if (token === "USDC") return parsedUsd;
    return solUsd != null ? parsedUsd / solUsd : NaN;
  }, [parsedUsd, token, solUsd]);

  const amountError = useMemo((): string | null => {
    if (!amount.trim()) return null; // untouched
    if (!Number.isFinite(parsedUsd) || parsedUsd <= 0)
      return "Enter an amount greater than zero.";
    if (!usdEntryReady) return null; // oracle notice + CTA gate handle it
    // Validate the CONVERTED base-unit amount with the exact rounding
    // the send path uses — a dust dollar figure can round to 0 lamports,
    // which would "succeed" on-chain moving nothing while still charging
    // the network fee.
    const baseUnits = Math.round(
      assetAmount * (token === "SOL" ? LAMPORTS_PER_SOL : 10 ** USDC_DECIMALS)
    );
    if (baseUnits < 1)
      return "Amount is below the smallest transferable unit.";
    // Tiny epsilon so "Max" (a float round-trip through the input)
    // never fails its own validation. Displayed ceiling is floored so
    // typing the shown figure always passes too.
    if (assetAmount > maxAmount + 1e-9)
      return `Exceeds the available ${usdPrecise(floorTo(maxUsd ?? 0, 2))}.`;
    return null;
  }, [amount, parsedUsd, assetAmount, usdEntryReady, maxAmount, maxUsd, token]);

  const amountValid = amount.trim().length > 0 && !amountError;

  // The signer can be null while signed out / Privy still booting —
  // read it per render (cheap global read) so the CTA gates honestly.
  // ── READINESS IS PER-TOKEN, BECAUSE THE TWO PATHS SIGN DIFFERENTLY ──
  // SOL still signs through the window-scoped SigmaWalletBridge
  // (readWindowSigner). USDC goes through the ledger path, which signs via the
  // Privy SNAPSHOT bridge — a different mechanism entirely. Gating USDC on the
  // window signer asked the wrong question and blocked it with "wallet signer
  // not ready" while the signer it actually uses was fine.
  //
  // It is also not REACTIVE: readWindowSigner() reads a global during render,
  // so if the bridge publishes after mount nothing re-renders and the modal
  // stays stuck on "not ready" until some other state change happens to
  // refresh it. The snapshot is context, so it re-renders properly.
  const snapshot = usePrivySnapshot();
  const solanaLinked = snapshot.linkedWallets.some(
    (w) => w.chainType === "solana"
  );
  // ── DO NOT PRE-BLOCK ON A SNAPSHOT THAT MAY STILL BE FILLING ──
  // Privy publishes EVM and Solana wallets independently, and the Solana list
  // can arrive later (or, when something is wrong, not at all). Gating the
  // button on `solanaLinked` turned that into a dead end reading "Wallet signer
  // not ready", with nothing to act on.
  //
  // The bridge already refuses precisely — walletFor() throws
  // SOLANA_WALLET_NOT_FOUND naming the address it wanted and listing every
  // wallet Privy DID report. That is a far better error than a disabled
  // button, and it cannot move money: it throws before anything is signed, and
  // the server has not locked at that point either.
  //
  // So require only that the SDK is up, and let the attempt produce the real
  // reason. `solanaLinked` still drives the warning copy below.
  const signerReady =
    token === "USDC" ? snapshot.ready : readWindowSigner() !== null;

  // USDC still needs SOL for the network fee (an SPL transfer's fee is
  // paid in lamports) — with zero SOL the send is guaranteed to die at
  // preflight with a raw RPC error, so gate the CTA with a readable
  // reason instead. The larger create-the-recipient's-ATA rent case is
  // checked in send() where we actually probe whether the ATA exists.
  // ── NOT gated on wallet.solBalance any more ──
  // That read comes from solanaConfig.ts, which is network-aware and DEFAULTS
  // TO DEVNET, so it is 0 for a user holding real mainnet SOL — it blocked
  // every USDC withdrawal with "you need SOL in this wallet". The fee and the
  // recipient's account rent are now checked SERVER-side in
  // /api/withdrawals, which can see the right network, and surface as
  // INSUFFICIENT_SOL_FOR_FEE before anything is locked.
  const usdcFeeShort = false;

  const canReview =
    wallet.ready &&
    !!wallet.address &&
    signerReady &&
    recipientValid &&
    amountValid &&
    // Never review at a guessed rate — SOL entry waits for the oracle.
    usdEntryReady &&
    // Never let a USDC review proceed on a balance we have not read yet — the
    // amount would be validated against 0.
    !(token === "USDC" && ledger.loading) &&
    !usdcFeeShort;

  const fillMax = () => {
    // FLOOR-truncate in DOLLARS (never toFixed — rounding to nearest
    // could push the figure past the spendable ceiling and fail the
    // validation the click was meant to satisfy). Flooring USD then
    // dividing by the same live price always lands ≤ maxAmount.
    if (maxUsd == null) return;
    setAmount(String(floorTo(maxUsd, 2)));
  };

  /** Freeze the dollars AND the exact asset amount, then review. */
  const goReview = () => {
    if (!Number.isFinite(assetAmount)) return;
    setReviewUsd(parsedUsd);
    // Belt-and-suspenders clamp: dust float noise can never overdraw.
    setReviewAssetAmount(Math.min(assetAmount, maxAmount));
    setError(null);
    setStep("review");
  };

  /** Build + sign + send + confirm the withdrawal. Runs only from the
   *  review step; every exit path clears the in-flight state. */
  // ══════════════════════════════════════════════════════════════════════
  //  USDC LEAVES THROUGH THE LEDGER. SOL DOES NOT GO THROUGH IT AT ALL.
  // ══════════════════════════════════════════════════════════════════════
  // This modal predates the USD ledger and sent BOTH tokens straight from the
  // wallet with sendRawTransaction. For SOL that is still correct: SOL is not
  // a ledger asset — the deposit watcher tracks the USDC mint only — so moving
  // it cannot make the books disagree.
  //
  // For USDC it was a silent drift generator. The deposit watcher observes only
  // INBOUND transfers, so an outbound one left the ledger claiming dollars that
  // custody no longer held. That is a SHORTFALL, which is exactly the condition
  // the reconciler now treats as CRITICAL — an alarm, not a brake: it 503s the
  // reconcile endpoint while the money paths stay open, because checkCustody is
  // deliberately outside solvencyBlock. And
  // this modal is mounted in the top bar on EVERY page, so it was one click
  // away from breaking the books app-wide.
  //
  // The USDC path now delegates to useWithdraw: build (locks the balance) →
  // sign → submit → the watcher confirms on chain and settles
  // USER_LOCKED → EXTERNAL_WORLD. Same ceremony, same error states; the
  // difference is that the ledger now knows.
  const { withdraw } = useWithdraw();

  const sendViaLedger = useCallback(async () => {
    setError(null);

    // The recipient's account rent and the network fee are checked SERVER-side
    // now (see /api/withdrawals). The client cannot do it: wallet.solBalance is
    // a devnet read. The server refuses with INSUFFICIENT_SOL_FOR_FEE BEFORE
    // taking a lock, and that message is mapped below.
    setStep("sending");
    // Dollars → integer micro-USD, from the amount FROZEN at review.
    // Never a float across this boundary: the ledger's unit is integer
    // µUSD and a float round-trip is how an off-by-one discrepancy
    // enters.
    const micro = BigInt(Math.round(reviewAssetAmount * 1_000_000)).toString();
    const res = await withdraw({
      chain,
      amountMicroUsd: micro,
      destination: recipient.trim(),
    });
    if (res.ok) {
      setSignature(res.txId);
      setStep("success");
      void wallet.refresh();
      // The lock already moved USER_AVAILABLE, so the ledger figure is stale
      // the instant this returns.
      invalidateLedgerBalance();
      void ledger.refresh();
      return;
    }
    // The server refuses BEFORE anything is locked or broadcast for every
    // error below, so returning to a retryable review step is safe.
    const friendly: Record<string, string> = {
      DESTINATION_IS_YOUR_OWN_WALLET:
        "That address is already your Sigma wallet, so the funds would not be leaving. Withdraw to an address outside Sigma.",
      AMOUNT_TOO_SMALL: "The minimum withdrawal is $1.00.",
      INSUFFICIENT_BALANCE: "That is more than your available balance.",
      LEDGER_UNHEALTHY:
        "Withdrawals are paused while an internal consistency check is investigated. Your funds are safe.",
      NO_WALLET_ON_CHAIN: "No Sigma wallet on that chain yet.",
      INSUFFICIENT_SOL_FOR_FEE:
        // NAMES NO NATIVE TOKEN. The rule is that a user never learns they
        // must acquire or hold one — so this no longer says "you need SOL".
        //
        // ⚠️ IT DOES NOT REMOVE THE REQUIREMENT. Without gas sponsorship the
        // wallet genuinely cannot pay, and this branch still fires; wording it
        // away would be a lie that leaves the user stuck with no explanation.
        // What actually retires this branch is enabling sponsorship
        // (NEXT_PUBLIC_SOLANA_SPONSOR / NEXT_PUBLIC_EVM_SPONSOR, both off —
        // see src/lib/gas/policy.ts), after which the platform fronts the fee
        // and recovers it inside the USD figure.
        "This payment can't go through from this wallet right now. Nothing was charged — try again shortly, or contact support.",
      NO_SOLANA_WALLET:
        "Privy has not finished loading your Solana wallet. Wait a moment and try again, or sign out and back in.",
      INVALID_DESTINATION: "That does not look like a valid Solana address.",
    };
    // ── SAY WHETHER THE MONEY CAME BACK, RATHER THAN ASSUMING IT DID ──
    // This used to assert "BROADCAST_REJECTED released the lock server-side,
    // so review is retryable". That stopped being true when the release paths
    // were gated: a rejection is NOT proof the transaction is dead (a lagging
    // node or a transient RPC error leaves signable bytes the user still
    // holds), so the server now HOLDS the lock and reports
    // balanceReleased:false. Retrying immediately then failed a second time
    // with INSUFFICIENT_BALANCE — telling the user their balance was too small
    // when it was their own previous attempt holding it.
    //
    // Holding the lock is correct. What was wrong is the client claiming
    // otherwise, so the message now follows the server's own answer.
    const heldByPriorAttempt = res.balanceReleased === false;
    setError(
      heldByPriorAttempt
        ? "That didn't go through, and the amount is still reserved while we " +
            "confirm it didn't reach the network. It frees up automatically " +
            "once we've checked — usually about a minute on Solana, and up to " +
            "15 minutes on the other chains, which have no transaction expiry " +
            "to check against."
        : friendly[res.error] ?? res.detail ?? res.error
    );
    // Back to review either way: with the lock held the retry is refused
    // cleanly, and the sweeper releases it once it has scanned the chain.
    setStep("review");
  }, [reviewAssetAmount, chain, recipient, withdraw, wallet, ledger]);

  const send = useCallback(async () => {
    if (step === "sending") return; // double-click guard
    // USDC is ledger-tracked; SOL is not. See the block above.
    if (token === "USDC") {
      await sendViaLedger();
      return;
    }
    const sender = wallet.address;
    if (!sender) {
      setError("Sigma wallet not connected.");
      return;
    }
    const signer = readWindowSigner();
    if (!signer) {
      setError("Sigma wallet isn't ready to sign — close and reopen the panel, or sign in again.");
      return;
    }
    setError(null);
    setStep("sending");
    // Hoisted so the catch block can tell "failed before broadcast"
    // (retry is trivially safe — nothing was sent) apart from "failed
    // after broadcast" (the tx may still land; a blind retry could
    // sign a SECOND transfer and move the funds twice).
    let sig: string | null = null;
    try {
      const senderPk = new PublicKey(sender);
      const recipientPk = new PublicKey(recipient.trim());

      // ── SOL ONLY BEYOND THIS POINT ──
      // The USDC branch that used to live here built an SPL transfer and
      // broadcast it directly, which moved custody without telling the ledger.
      // It is GONE rather than left unreachable: dead code in a money path is
      // an invitation to delete the guard above and silently reactivate a
      // drift generator. USDC now returns at the top of send() via
      // sendViaLedger(), and this throw makes a future mis-edit loud instead
      // of quietly wrong.
      if (token !== "SOL") {
        throw new Error(
          "Only SOL withdrawals are sent from the client; USDC must go " +
            "through the ledger path (sendViaLedger)."
        );
      }
      const tx = new Transaction();
      tx.add(
        SystemProgram.transfer({
          fromPubkey: senderPk,
          toPubkey: recipientPk,
          lamports: Math.round(reviewAssetAmount * LAMPORTS_PER_SOL),
        })
      );

      // Fresh blockhash inside the send (never cached across retries)
      // + explicit feePayer — same recipe as useSigma.
      const blockhash = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = senderPk;
      tx.recentBlockhash = blockhash.blockhash;

      // Sign via the bridge — Privy holds the key; we never see it.
      // (`sentSig` is a const narrowing of the hoisted `sig` so the
      // closures below type-check — same value.)
      const signed = await signer.signTransaction(tx);
      const sentSig = await connection.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      sig = sentSig;

      // Confirm — blockhash strategy (bounded by lastValidBlockHeight)
      // raced against a hard timeout so the spinner can't hang forever.
      const conf = await Promise.race([
        connection.confirmTransaction(
          {
            signature: sentSig,
            blockhash: blockhash.blockhash,
            lastValidBlockHeight: blockhash.lastValidBlockHeight,
          },
          "confirmed"
        ),
        new Promise<never>((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  `Confirmation timed out — check the transaction on the explorer (${shortSig(sentSig)}).`
                )
              ),
            CONFIRM_TIMEOUT_MS
          )
        ),
      ]);
      if (conf.value.err) {
        throw new Error(
          `Transaction failed on-chain: ${JSON.stringify(conf.value.err)}`
        );
      }

      setSignature(sig);
      setStep("success");
      // Refresh the panel's balances; a failure here shouldn't mask
      // the successful send.
      void wallet.refresh();
    } catch (e) {
      const message =
        e instanceof Error && e.message
          ? e.message
          : "Withdrawal failed — please try again.";

      // Nothing was broadcast — retrying is trivially safe.
      if (!sig) {
        setError(message);
        setStep("review");
        return;
      }

      // Blockhash expiry is the ONE post-broadcast failure that proves
      // the tx is dead (lastValidBlockHeight passed without inclusion),
      // so it's the only one that safely re-arms Confirm.
      if (e instanceof TransactionExpiredBlockheightExceededError) {
        setError(
          "The transaction expired before it was confirmed — nothing was sent. You can safely try again."
        );
        setStep("review");
        return;
      }

      // Any other post-broadcast failure (the 90s wall-clock timeout,
      // a websocket drop mid-confirm, …) means the signed tx MAY still
      // land — the timeout carries no tx-death guarantee the way
      // blockhash expiry does. Ask the RPC for the signature's fate
      // before deciding: blindly returning to a retryable review step
      // would invite the user to sign a SECOND transfer with a fresh
      // blockhash, and both could confirm (double-send).
      setSignature(sig);
      try {
        const st = await connection.getSignatureStatuses([sig]);
        const status = st.value[0];
        if (
          status?.confirmationStatus === "confirmed" ||
          status?.confirmationStatus === "finalized"
        ) {
          if (status.err) {
            // Landed AND failed — funds didn't move, retry is safe.
            setError(
              `Transaction failed on-chain: ${JSON.stringify(status.err)}`
            );
            setStep("review");
            return;
          }
          // Landed fine — the "timeout" was just a slow confirm.
          setStep("success");
          void wallet.refresh();
          return;
        }
      } catch {
        // Status probe failed too — fall through to the unknown state.
      }

      // Fate unknown: land in a TERMINAL state (explorer link, no
      // Confirm button) so the user verifies before ever re-sending.
      setError(message);
      setStep("unknown");
    }
  }, [step, wallet, recipient, token, reviewAssetAmount, connection, sendViaLedger]);

  // Client-only modal — nothing to portal during SSR.
  if (typeof document === "undefined") return null;

  const busy = step === "sending";

  return createPortal(
    // items-start + overflow-y-auto below sm: at 375×812 this card is taller
    // than the viewport (and the software keyboard halves it again), so
    // centering clipped both ends and stranded the "Review withdrawal" CTA
    // with no scroll path to it.
    <div
      className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-md flex items-start justify-center overflow-y-auto sm:items-center px-4 py-6"
      onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div
        role="dialog"
        aria-label="Withdraw"
        className="w-full max-w-[440px] rounded-3xl border border-ink-700 bg-ink-800 shadow-[0_24px_70px_-20px_rgba(16,185,129,0.35),0_0_0_1px_rgba(16,185,129,0.08)] overflow-hidden"
      >
        {/* ── Quiet brand band ────────── */}
        <div className="relative bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent px-7 pt-7 pb-5">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300 disabled:opacity-40"
          >
            <X size={18} />
          </button>
          <div className="flex items-center gap-3">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
              <ArrowUpRight size={18} strokeWidth={2.5} />
            </span>
            <h3 className="text-[18px] font-extrabold tracking-tight text-white">
              Withdraw
            </h3>
          </div>
          <p className="text-[13px] text-ink-300 leading-relaxed mt-2.5 max-w-[36ch]">
            {/* Deliberately does NOT claim the balance is chain-free. USDC
                spends your unified USD balance, but this modal settles it on
                Solana — a user whose custody sits on Base will be told so
                (INSUFFICIENT_CUSTODY_ON_CHAIN) rather than misled here. */}
            Withdraw your USD balance on any chain that holds it, or send SOL
            on Solana — amounts are in dollars. On-chain and can&apos;t be
            reversed.
          </p>
        </div>

        {/* ── Body ─────────────────────────────────────────────── */}
        <div className="px-7 pb-7 pt-2 space-y-5">
          {step === "success" && signature ? (
            /* SUCCESS — signature + explorer link */
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl bg-gradient-to-br from-emerald-500/15 via-emerald-500/8 to-transparent border border-emerald-500/30 px-4 py-3.5">
                <span className="shrink-0 inline-flex items-center justify-center h-8 w-8 rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
                  <Check size={15} strokeWidth={2.75} />
                </span>
                <div className="min-w-0 pt-0.5">
                  <div className="text-[13px] font-bold text-emerald-200">
                    Withdrawal sent
                  </div>
                  <p className="text-[12px] text-emerald-100/80 leading-relaxed mt-0.5 tabular-nums">
                    {usdPrecise(reviewUsd)} in{" "}
                    {token === "SOL" ? "SOL" : assetSymbol} →{" "}
                    {recipient.trim().slice(0, 4)}…{recipient.trim().slice(-4)}
                  </p>
                </div>
              </div>
              <a
                href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-700 bg-ink-900/60 hover:bg-ink-800 transition text-[13px] font-bold text-white"
              >
                <ExternalLink size={14} />
                <span className="font-mono text-[12px]">{shortSig(signature)}</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-11 rounded-xl bg-green-500 hover:bg-green-400 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out active:scale-[0.98]"
              >
                Done
              </button>
            </div>
          ) : step === "unknown" && signature ? (
            /* UNKNOWN — tx broadcast but fate unestablished. Terminal
               on purpose: no Confirm button, because the signed tx may
               still land and a re-send would move the funds twice. */
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3.5">
                <TriangleAlert
                  size={15}
                  className="shrink-0 mt-0.5 text-yellow-400"
                />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-yellow-200">
                    Transaction status unknown
                  </div>
                  <p className="text-[12px] text-yellow-100/80 leading-relaxed mt-0.5">
                    The withdrawal was broadcast but confirmation didn&apos;t
                    come back in time — it may still complete. Check the
                    transaction on the explorer before sending again, or
                    your funds could move twice.
                  </p>
                </div>
              </div>
              <a
                href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-700 bg-ink-900/60 hover:bg-ink-800 transition text-[13px] font-bold text-white"
              >
                <ExternalLink size={14} />
                <span className="font-mono text-[12px]">
                  {shortSig(signature)}
                </span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-11 rounded-xl border border-ink-700 bg-white/[0.04] hover:bg-white/[0.08] text-white font-bold text-[15px] transition"
              >
                Close
              </button>
            </div>
          ) : step === "review" || step === "sending" ? (
            /* REVIEW / SENDING — irreversible-action confirm step */
            <div className="space-y-4">
              {error && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3">
                  <TriangleAlert
                    size={15}
                    className="shrink-0 mt-0.5 text-red-400"
                  />
                  <p className="text-[12px] text-red-200 leading-relaxed break-words min-w-0">
                    {error}
                  </p>
                </div>
              )}
              <div className="rounded-2xl border border-ink-700 bg-ink-900/40 overflow-hidden divide-y divide-ink-700/70">
                <div className="px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500 mb-1">
                    Amount
                  </div>
                  <div className="text-[16px] font-extrabold text-white tabular-nums">
                    {usdPrecise(reviewUsd)}{" "}
                    <span className="text-[12px] font-bold text-ink-400">
                      in {token === "SOL" ? "SOL" : assetSymbol}
                    </span>
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500 mb-1">
                    To
                  </div>
                  <div className="font-mono text-[12px] text-white break-all leading-relaxed">
                    {recipient.trim()}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-ink-500 leading-relaxed">
                Double-check the address — on-chain transfers can&apos;t be
                undone or recalled.
              </p>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep("form");
                  }}
                  disabled={busy}
                  className="flex-1 h-11 rounded-xl border border-ink-700 bg-white/[0.04] hover:bg-white/[0.08] text-white font-bold text-[14px] transition disabled:opacity-40"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void send()}
                  disabled={busy}
                  className={cn(
                    "flex-1 h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 text-black font-extrabold text-[14px] tracking-tight transition-all duration-150 ease-out",
                    busy
                      ? "opacity-70 cursor-wait"
                      : "hover:bg-green-400 active:scale-[0.98]"
                  )}
                >
                  {busy ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Sending…</span>
                    </>
                  ) : (
                    <span>Confirm withdrawal</span>
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* FORM — token / recipient / amount */
            <div className="space-y-4">
              {/* Token toggle */}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400 mb-2">
                  Asset
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(["SOL", "USDC"] as const).map((t) => {
                    const disabled = t === "USDC" && !usdcAvailable;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setToken(t);
                          setAmount("");
                        }}
                        disabled={disabled}
                        title={
                          disabled ? "No USDC in this wallet yet" : undefined
                        }
                        className={cn(
                          "h-10 rounded-xl border text-[13px] font-bold transition",
                          token === t
                            ? "border-green-400/50 bg-green-400/10 text-green-300"
                            : "border-ink-700 bg-ink-900/40 text-ink-300 hover:bg-ink-800",
                          disabled && "opacity-40 cursor-not-allowed"
                        )}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Chain picker — USDC only. SOL is Solana by definition. */}
              {token === "USDC" && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400 mb-2">
                    Withdraw on
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(custody.chains ?? []).map((c) => {
                      // null available = unknown (no wallet, or an unreadable
                      // RPC). NEVER render that as $0 and never silently
                      // disable — say which it is.
                      const known = c.available !== null;
                      const amount = known ? Number(c.available) / 1e6 : null;
                      const empty = known && (c.available as bigint) <= 0n;
                      const disabled = !known || empty;
                      return (
                        <button
                          key={c.chain}
                          type="button"
                          onClick={() => {
                            setChain(c.chain);
                            setAmount("");
                            setRecipient("");
                          }}
                          disabled={disabled}
                          title={
                            c.error === "NO_WALLET"
                              ? "No wallet on this chain yet"
                              : !known
                                ? "Could not read this chain right now"
                                : empty
                                  ? `No ${c.assetSymbol} on ${c.label} yet`
                                  : undefined
                          }
                          className={cn(
                            "h-auto py-2 px-2.5 rounded-xl border text-left transition",
                            chain === c.chain
                              ? "border-green-400/50 bg-green-400/10"
                              : "border-ink-700 bg-ink-900/40 hover:bg-ink-800",
                            disabled && "opacity-40 cursor-not-allowed"
                          )}
                        >
                          <div className="text-[12px] font-bold text-white">
                            {c.label}
                          </div>
                          <div className="text-[11px] tabular-nums text-ink-400">
                            {known
                              ? `$${(amount as number).toFixed(2)} ${c.assetSymbol}`
                              : c.error === "NO_WALLET"
                                ? "no wallet"
                                : "unavailable"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {custody.loading && (
                    <div className="mt-1.5 text-[11px] text-ink-500">
                      Checking where your balance is…
                    </div>
                  )}
                  {chainRow && !chainRow.canonical && (
                    // Binance-Peg USDC and USDG are NOT redeemable 1:1 with
                    // Circle and carry independent depeg risk. The user is
                    // choosing to hold that, so say so.
                    <div className="mt-1.5 text-[11px] text-amber-300/80">
                      {chainRow.label} settles in {chainRow.assetSymbol}, which
                      is not Circle-issued USDC.
                    </div>
                  )}
                </div>
              )}

              {/* Recipient */}
              <div>
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                    Recipient address
                  </div>
                  {/* Whose address was pre-filled, while it is still that
                      address. Display only, and it disappears the moment the
                      field is edited — it must never label a different
                      wallet than the one it was handed. */}
                  {recipientLabel && recipient.trim() === (initialRecipient?.trim() ?? "") && (
                    <span className="text-[11px] font-semibold text-green-400">
                      @{recipientLabel}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder={
                    token === "USDC" && chain !== "solana"
                      ? `${CHAINS[chain].label} address (0x…)`
                      : "Solana address"
                  }
                  spellCheck={false}
                  autoComplete="off"
                  className={cn(
                    "w-full h-11 rounded-xl border bg-ink-900/60 px-3.5 font-mono text-[12px] text-white placeholder:text-ink-600 outline-none transition",
                    recipientError
                      ? "border-red-500/50 focus:border-red-400"
                      : "border-ink-700 focus:border-green-400/50"
                  )}
                />
                {recipientError && (
                  <p className="text-[11px] text-red-400 mt-1.5">
                    {recipientError}
                  </p>
                )}
              </div>

              {/* Amount */}
              <div>
                <div className="flex items-baseline justify-between mb-2">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                    Amount
                  </div>
                  <div className="text-[11px] text-ink-500 tabular-nums">
                    {/* Floor-truncated so typing the displayed figure
                        always passes the <= max validation. Both assets
                        show a dollar ceiling (USD-first); SOL's is
                        withheld ("—") while the oracle is down. */}
                    Available:{" "}
                    {maxUsd == null ? "—" : usdPrecise(floorTo(maxUsd, 2))}
                  </div>
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-bold text-ink-400">
                    $
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    autoComplete="off"
                    className={cn(
                      "w-full h-11 rounded-xl border bg-ink-900/60 pl-7 pr-16 text-[14px] font-bold text-white tabular-nums placeholder:text-ink-600 outline-none transition",
                      amountError
                        ? "border-red-500/50 focus:border-red-400"
                        : "border-ink-700 focus:border-green-400/50"
                    )}
                  />
                  <button
                    type="button"
                    onClick={fillMax}
                    disabled={maxUsd == null || maxUsd <= 0}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-7 px-2.5 rounded-lg bg-green-400/10 border border-green-400/30 text-[11px] font-bold text-green-300 hover:bg-green-400/20 transition disabled:opacity-40"
                  >
                    Max
                  </button>
                </div>
                {amountError ? (
                  <p className="text-[11px] text-red-400 mt-1.5">{amountError}</p>
                ) : token === "SOL" && !usdEntryReady ? (
                  <p className="text-[11px] text-yellow-400 mt-1.5">
                    Live price unavailable right now — dollar entry needs
                    it. Try again in a moment.
                  </p>
                ) : token === "SOL" ? (
                  <p className="text-[11px] text-ink-500 mt-1.5">
                    A small amount is reserved for network fees.
                  </p>
                ) : usdcFeeShort ? (
                  <p className="text-[11px] text-red-400 mt-1.5">
                    You need a small network-fee balance in this wallet
                    before {assetSymbol} can be sent.
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                onClick={goReview}
                disabled={!canReview}
                className={cn(
                  "w-full h-11 rounded-xl bg-green-500 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out",
                  canReview
                    ? "hover:bg-green-400 active:scale-[0.98] shadow-[0_10px_28px_-12px_rgba(74,222,128,0.7)]"
                    : "opacity-40 cursor-not-allowed"
                )}
              >
                {!wallet.ready || !wallet.address
                  ? "Wallet not connected"
                  : !signerReady
                    ? "Wallet signer not ready"
                    : usdcFeeShort
                      ? "Need funds for network fees"
                      : !usdEntryReady
                        ? "Waiting for live price"
                        : "Review withdrawal"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
