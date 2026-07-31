"use client";

// Badges & Subscriptions modal — the three-tier badge showcase opened
// from the left rail's Organizations tile (the hollow green seal in the
// bottom-left utility group).
//
// This is the storefront for Sigma's badge subscription tiers:
//
//   • Matrix     — $18/mo         — personal hollow matrix-green seal
//   • Team Delta — $9/member/mo   — Δ badge for every ACTIVE org member
//   • Gold       — $99/mo         — organization gold checkmark (org + owner)
//
// The 2× Diamond rewards multiplier is an ORG-tier perk: Gold and Team
// Delta wear the "2×" diamond chip; Matrix deliberately does NOT — the
// $18/mo tier buys the badge only (product decision, badge-billing
// phase 1, matching src/lib/subscriptionPerks.ts).
//
// Portal + overlay mechanics follow the MaxAIModal precedent exactly
// (createPortal to <body>, Esc + backdrop close, body scroll lock),
// but this one centers on screen with a blurred backdrop since it's a
// deliberate "storefront" moment rather than a co-pilot popover.
//
// Previews render the REAL badge components (HollowCheckSeal /
// VerifiedCheck / BadgeIcon's DeltaGlyph) — never mock images or local
// forks — so what users buy is pixel-for-pixel what renders next to
// names in feeds.
//
// CTA wiring:
//   • "Already active" state → GET /api/me/subscriptions on open (the
//     real status endpoint — a live matrix entry flips the card to
//     "Active ✓" before any checkout attempt; the checkout 409s below
//     remain as backstops only).
//   • Matrix (card) → POST /api/subscriptions/matrix/checkout
//       200 { url }                  → window.location.assign(url)
//       409 { error: ALREADY_SUBSCRIBED } → card flips to "Active ✓"
//       503 { error: STRIPE_NOT_CONFIGURED } / network → inline error
//   • Matrix (USDC) → two-phase flow against /api/subscriptions/solana/create:
//       1. GET  → { destination, mint, amountUsd, amountAtomic } (409 → Active)
//       2. sign + send the SPL transfer with the Sigma Wallet — the
//          EXACT WithdrawModal recipe (readWindowSigner bridge,
//          idempotent dest-ATA create, SOL fee floor, blockhash confirm
//          raced against a hard timeout, double-send guard, terminal
//          unknown state that only ever re-runs the POST — re-SIGNING
//          after a broadcast could move the money twice)
//       3. POST { signature, walletAddress } → server verifies on-chain
//          and creates/extends the GREEN_MATRIX sub → "Active ✓"
//   • Gold + Team Delta → /orgs/new (the create-org flow already prices
//     the $99 base + $9 seats, and its dashboard checkout takes card OR
//     USDC), with a "Manage your organizations" footer link to /orgs.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  Connection,
  PublicKey,
  Transaction,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Loader2, Check, Wallet } from "lucide-react";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { DeltaGlyph } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { priceUsd } from "@/lib/pricing";

interface BadgesModalProps {
  open: boolean;
  onClose: () => void;
  /** Dev-preview only (/badges-preview): overrides the status fetch so
   *  the Delta gray-out / active states are demoable sessionless. */
  demo?: { goldOrg: { slug: string; status: string } | null };
}

/* House button idioms — reused, not bespoke (fix 3):
 *   primary  = the left-nav "+ Create" / wallet-panel Referrals CTA
 *              (solid green, black extrabold, glow + hover lift)
 *   secondary= the wallet-panel Dashboard/Membership ghost
 *              (translucent white fill, ink border, green hover ring) */
const BTN_PRIMARY =
  "w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px shadow-[0_10px_28px_-12px_rgba(74,222,128,0.7)]";
const BTN_SECONDARY =
  "w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.05] border border-ink-700 hover:bg-white/[0.09] hover:border-green-400/40 text-white text-[12px] font-bold transition-all duration-150 ease-out active:scale-[0.98]";

/** Exact payment-line copy (fix 4) — user-specified wording. */
const PAY_LINE =
  "Payable via Solana USDC with your Privy wallet or any other connected wallet.";

/** Matrix CTA lifecycle. "active" is sticky for the session once the
 *  status endpoint (or a checkout 409 / verified USDC payment) confirms
 *  the viewer holds the subscription — reopening the modal keeps
 *  showing "Active ✓" instead of re-offering checkout. */
type MatrixStatus = "idle" | "loading" | "active";

/** USDC CTA lifecycle. "unknown" is the post-broadcast terminal state —
 *  the transfer MAY have landed, so the button degrades to a POST-only
 *  "Retry verification" (never re-signs; see WithdrawModal precedent). */
type UsdcStatus = "idle" | "sending" | "unknown";

/** Displayed/gating price for the Matrix tier — the server quotes the
 *  canonical amount on GET, this is only the pre-flight balance gate. */
const MATRIX_USD = priceUsd("membershipMonthly", "web");

/** Same fee constants as WithdrawModal — conservative SOL floor for an
 *  SPL transfer's network fee, and ATA rent when the treasury token
 *  account needs creating (paid by the sender). */
const USDC_FEE_FLOOR_SOL = 0.00001;
const ATA_RENT_SOL = 0.00204;

/** Hard ceiling on confirmation wait — belt-and-suspenders on top of
 *  the lastValidBlockHeight bound so the spinner can't spin forever. */
const CONFIRM_TIMEOUT_MS = 90_000;

export function BadgesModal({ open, onClose, demo }: BadgesModalProps) {
  const [matrixStatus, setMatrixStatus] = useState<MatrixStatus>("idle");
  const [matrixError, setMatrixError] = useState<string | null>(null);
  // Richer live-sub info from /api/me/subscriptions — lets the Active
  // card render the GRACE state honestly (badge still live per the
  // perk rule, but the clock is running) and keep the USDC rail open
  // as a RENEW action. Null when "active" came from a checkout 409.
  const [matrixInfo, setMatrixInfo] = useState<{
    status: "ACTIVE" | "GRACE_PERIOD";
    method: "STRIPE" | "SOLANA";
    currentPeriodEnd: string;
  } | null>(null);
  const [usdcStatus, setUsdcStatus] = useState<UsdcStatus>("idle");
  const [usdcError, setUsdcError] = useState<string | null>(null);
  // Signature held for the "unknown" state's POST-only retry.
  const [usdcSig, setUsdcSig] = useState<string | null>(null);

  // Purchase-time referral — per-purchase attribution: always editable,
  // prefilled with the signup referrer as a convenience, validated live
  // via /api/referrals/validate. ONE field per purchasing card (fix 1):
  // the Matrix value rides both Matrix rails; the Gold value survives
  // the /orgs/new handoff via sessionStorage (consumed + cleared by the
  // org dashboard's activation card prefill).
  const [matrixReferral, setMatrixReferral] = useState("");
  const [goldReferral, setGoldReferral] = useState("");
  // Signup referrer username — the ReferralFields' shared prefill.
  const [prefillReferrer, setPrefillReferrer] = useState<string | null>(null);
  // The viewer's owned org (ACTIVE|PAST_DUE) — drives the Delta card's
  // gray-out (fix 2): Delta is purchasable only through a PAID org.
  const [goldOrg, setGoldOrg] = useState<{
    slug: string;
    status: string;
  } | null>(demo ? demo.goldOrg : null);

  const wallet = useSigmaWallet();
  // Same connection recipe as the trade path / WithdrawModal.
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
    []
  );

  // Esc to close + body scroll lock — identical to MaxAIModal, except
  // close is refused while a signed USDC transfer is confirming (the
  // GiftPointsModal `!busy` guard): closing mid-flight would re-arm the
  // Pay button on reopen and invite a second $18 broadcast.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && usdcStatus !== "sending") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose, usdcStatus]);

  // Clear transient state on each open: a stale error shouldn't greet
  // the user next time, and an in-flight "loading" (user navigated
  // back from Stripe via bfcache) should re-offer the button. The
  // sticky "active" state survives on purpose — and so do the USDC
  // "sending" and "unknown" states (a signed transfer may still be
  // settling; re-arming Pay here would invite a second broadcast, and
  // only the POST-only retry is safe, never a fresh signing round).
  useEffect(() => {
    if (!open) return;
    setMatrixError(null);
    setMatrixStatus((s) => (s === "loading" ? "idle" : s));
    setUsdcError((e) =>
      usdcStatus === "unknown" || usdcStatus === "sending" ? e : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Real "already active" state — one status fetch per open. 401
  // (signed out) and network errors degrade silently to the idle
  // storefront; the checkout 409s still backstop those cases.
  useEffect(() => {
    if (!open || demo) return;
    let cancelled = false;
    fetch("/api/me/subscriptions")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            matrix?: {
              status: "ACTIVE" | "GRACE_PERIOD";
              method: "STRIPE" | "SOLANA";
              currentPeriodEnd: string;
            } | null;
            goldOrg?: { slug: string; status: string } | null;
          } | null
        ) => {
          if (cancelled || !data) return;
          if (data.goldOrg) {
            setGoldOrg({ slug: data.goldOrg.slug, status: data.goldOrg.status });
          }
          if (!data.matrix) return;
          setMatrixStatus("active");
          setMatrixInfo({
            status: data.matrix.status,
            method: data.matrix.method,
            currentPeriodEnd: data.matrix.currentPeriodEnd,
          });
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Referral prefill — the signup referrer, when one exists, as a
  // per-purchase DEFAULT (fully editable; the buyer can clear or name
  // someone else on every purchase). Seeded into each ReferralField.
  useEffect(() => {
    if (!open || demo) return;
    let cancelled = false;
    fetch("/api/referrals/validate")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { default?: { username?: string } | null } | null) => {
        if (!cancelled && data?.default?.username) {
          setPrefillReferrer(data.default.username);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function startMatrixCheckout() {
    if (matrixStatus !== "idle") return;
    setMatrixError(null);
    setMatrixStatus("loading");
    try {
      const res = await fetch("/api/subscriptions/matrix/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Purchase-time referral rides the checkout; the server resolves
        // + stamps it into the session metadata (400 on garbage input).
        body: JSON.stringify({ referral: matrixReferral.trim() || null }),
      });
      if (res.status === 400) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setMatrixStatus("idle");
        setMatrixError(
          data?.error === "REFERRAL_INVALID"
            ? "That referral code or @handle didn't resolve — fix or clear it."
            : "Couldn't start checkout — please try again."
        );
        return;
      }
      if (res.status === 409) {
        // ALREADY_SUBSCRIBED — the viewer holds an ACTIVE/GRACE_PERIOD
        // Matrix subscription. Not an error: flip the card to Active.
        setMatrixStatus("active");
        return;
      }
      if (res.status === 503) {
        // STRIPE_NOT_CONFIGURED — honest state, no fake checkout.
        setMatrixStatus("idle");
        setMatrixError("Payments aren't configured on this server yet.");
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        url?: unknown;
      } | null;
      if (res.ok && data && typeof data.url === "string") {
        // Hand off to Stripe Checkout. Keep the spinner spinning while
        // the browser navigates — reverting to "idle" here would flash
        // a clickable button during the redirect.
        window.location.assign(data.url);
        return;
      }
      setMatrixStatus("idle");
      setMatrixError("Couldn't start checkout — please try again.");
    } catch {
      setMatrixStatus("idle");
      setMatrixError("Network error — please try again.");
    }
  }

  /* ── USDC (Sigma Wallet) payment ─────────────────────────────────── */

  // A SOLANA sub in its grace window keeps the USDC rail open as a
  // RENEW action even though the card shows Active — the server's
  // extend-not-duplicate semantics make the payment a catch-up, and
  // hiding the rail here would strand exactly the user the grace
  // window exists for.
  const graceRenewable =
    matrixInfo?.status === "GRACE_PERIOD" && matrixInfo.method === "SOLANA";

  // Signer readiness read per render (cheap global) so the CTA gates
  // honestly while Privy boots / when signed out.
  const signerReady = readWindowSigner() !== null;
  const walletConnected = wallet.ready && !!wallet.address;
  const usdcShort =
    walletConnected &&
    wallet.usdcBalance !== null &&
    wallet.usdcBalance < MATRIX_USD;
  const canPayUsdc = walletConnected && signerReady && !usdcShort;

  // Disabled-state hint under the USDC button — one honest reason at a
  // time, mirroring WithdrawModal's CTA copy.
  // Actionable state hints only — the static "how do I pay" line is
  // the exact PAY_LINE copy (fix 4), so the old connect message is
  // covered by it and no longer repeated here.
  const usdcHint = !walletConnected
    ? null
    : !signerReady
      ? "Wallet signer not ready — sign in again."
      : usdcShort
        ? `Not enough USDC — $${MATRIX_USD} needed in your Sigma Wallet.`
        : null;

  /** Phase 2 of the USDC flow: hand the signature to the server for
   *  on-chain verification. Idempotent server-side (keyed on the
   *  signature), so the "unknown" state may safely re-run JUST this. */
  async function claimUsdcPayment(
    signature: string,
    walletAddress: string
  ): Promise<void> {
    const res = await fetch("/api/subscriptions/solana/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        signature,
        walletAddress,
        // Per-purchase referral — resolved server-side at the verify
        // step (invalid input degrades to no-referrer, never fails a
        // claim whose USDC already moved).
        referral: matrixReferral.trim() || null,
      }),
    });
    if (res.status === 409) {
      // ALREADY_SUBSCRIBED (Stripe-side) — not an error.
      setUsdcStatus("idle");
      setMatrixStatus("active");
      return;
    }
    if (!res.ok) {
      throw new Error(
        res.status === 402
          ? "The payment couldn't be verified on-chain yet."
          : "The server couldn't record the payment."
      );
    }
    setUsdcSig(null);
    setUsdcError(null);
    setUsdcStatus("idle");
    setMatrixStatus("active");
    // A grace-window renewal just cleared the arrears — reflect it so
    // the yellow nudge disappears without a refetch.
    setMatrixInfo((i) => (i ? { ...i, status: "ACTIVE" } : i));
    void wallet.refresh();
  }

  /** POST-only retry for the terminal "unknown" state — never re-signs. */
  async function retryUsdcClaim() {
    if (usdcStatus !== "unknown" || !usdcSig || !wallet.address) return;
    setUsdcError(null);
    setUsdcStatus("sending");
    try {
      await claimUsdcPayment(usdcSig, wallet.address);
    } catch (e) {
      setUsdcError(
        e instanceof Error && e.message
          ? `${e.message} If the USDC left your wallet, retry in a minute — the payment is claimed by its signature, never charged twice.`
          : "Verification failed — retry in a minute."
      );
      setUsdcStatus("unknown");
    }
  }

  /** Full USDC flow: GET params → build + sign + send the SPL transfer
   *  via the Sigma Wallet bridge → confirm → POST the signature. Also
   *  the grace-window RENEW action (see graceRenewable). */
  async function payWithUsdc() {
    if (matrixStatus !== "idle" && !graceRenewable) return;
    if (usdcStatus !== "idle") return;
    setMatrixError(null);
    setUsdcError(null);
    setUsdcStatus("sending");
    // Hoisted so the catch can tell pre-broadcast (retry trivially safe)
    // from post-broadcast (re-signing could double-send) failures.
    let sig: string | null = null;
    try {
      // 1) Server-quoted transfer params (treasury, mint, amount).
      const initRes = await fetch("/api/subscriptions/solana/create");
      if (initRes.status === 409) {
        setUsdcStatus("idle");
        setMatrixStatus("active");
        return;
      }
      if (initRes.status === 401) {
        throw new Error("Sign in to subscribe.");
      }
      const init = (await initRes.json().catch(() => null)) as {
        destination?: unknown;
        mint?: unknown;
        amountUsd?: unknown;
        amountAtomic?: unknown;
      } | null;
      if (
        !initRes.ok ||
        !init ||
        typeof init.destination !== "string" ||
        typeof init.mint !== "string" ||
        typeof init.amountAtomic !== "number"
      ) {
        throw new Error("USDC payments aren't configured on this server yet.");
      }
      const amountUsd =
        typeof init.amountUsd === "number" ? init.amountUsd : MATRIX_USD;

      const sender = wallet.address;
      const signer = readWindowSigner();
      if (!sender || !signer) {
        throw new Error(
          "Sigma Wallet isn't ready to sign — close and reopen, or sign in again."
        );
      }
      if ((wallet.usdcBalance ?? 0) < amountUsd) {
        throw new Error(
          `Not enough USDC — $${amountUsd} needed in your Sigma Wallet.`
        );
      }

      // 2) Build the transfer — WithdrawModal's exact recipe.
      const senderPk = new PublicKey(sender);
      const destPk = new PublicKey(init.destination);
      const mintPk = new PublicKey(init.mint);
      const senderAta = getAssociatedTokenAddressSync(mintPk, senderPk);
      // allowOwnerOffCurve: the treasury may be a program account.
      const destAta = getAssociatedTokenAddressSync(mintPk, destPk, true);

      const tx = new Transaction();
      let destAtaExists = false;
      let ataProbeSucceeded = true;
      try {
        destAtaExists =
          (await connection.getAccountInfo(destAta, "confirmed")) !== null;
      } catch {
        destAtaExists = false;
        ataProbeSucceeded = false;
      }
      if (!destAtaExists) {
        // Creating the treasury ATA costs ~0.002 SOL rent on top of the
        // fee, paid by the sender — fail readably instead of at preflight.
        // Only enforced when the probe truly confirmed it's missing; on
        // an RPC hiccup the idempotent create is a no-op on-chain.
        if (
          ataProbeSucceeded &&
          (wallet.solBalance ?? 0) < ATA_RENT_SOL + USDC_FEE_FLOOR_SOL
        ) {
          throw new Error(
            "You need ~0.0021 SOL in your Sigma Wallet to cover network fees for this payment."
          );
        }
        tx.add(
          createAssociatedTokenAccountIdempotentInstruction(
            senderPk,
            destAta,
            destPk,
            mintPk
          )
        );
      } else if ((wallet.solBalance ?? 0) < USDC_FEE_FLOOR_SOL) {
        throw new Error(
          "You need a small amount of SOL in your Sigma Wallet to pay the network fee."
        );
      }
      tx.add(
        createTransferInstruction(
          senderAta,
          destAta,
          senderPk,
          BigInt(Math.round(init.amountAtomic))
        )
      );

      // Fresh blockhash inside the send (never cached across retries).
      const blockhash = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = senderPk;
      tx.recentBlockhash = blockhash.blockhash;

      // Sign via the bridge — Privy holds the key; we never see it.
      const signed = await signer.signTransaction(tx);
      const sentSig = await connection.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      sig = sentSig;

      // Confirm — blockhash strategy raced against a hard timeout.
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
            () => reject(new Error("Confirmation timed out.")),
            CONFIRM_TIMEOUT_MS
          )
        ),
      ]);
      if (conf.value.err) {
        throw new Error(
          `Transfer failed on-chain: ${JSON.stringify(conf.value.err)}`
        );
      }

      // 3) Verified transfer → claim the subscription.
      await claimUsdcPayment(sentSig, sender);
    } catch (e) {
      const message =
        e instanceof Error && e.message
          ? e.message
          : "Payment failed — please try again.";

      // Nothing broadcast — retrying is trivially safe.
      if (!sig) {
        setUsdcError(message);
        setUsdcStatus("idle");
        return;
      }

      // Blockhash expiry is the ONE post-broadcast failure that proves
      // the tx is dead, so it alone re-arms the full button.
      if (e instanceof TransactionExpiredBlockheightExceededError) {
        setUsdcError(
          "The transaction expired before confirming — nothing was sent. You can safely try again."
        );
        setUsdcStatus("idle");
        return;
      }

      // Post-broadcast, fate uncertain (or the claim POST failed after
      // a confirmed transfer). Probe the signature once: if it landed
      // clean, re-run the idempotent claim; on-chain failure re-arms.
      try {
        const st = await connection.getSignatureStatuses([sig]);
        const status = st.value[0];
        if (
          status?.confirmationStatus === "confirmed" ||
          status?.confirmationStatus === "finalized"
        ) {
          if (status.err) {
            setUsdcError(
              `Transfer failed on-chain: ${JSON.stringify(status.err)}`
            );
            setUsdcStatus("idle");
            return;
          }
          await claimUsdcPayment(sig, wallet.address!);
          return;
        }
      } catch {
        // Probe/claim failed too — fall through to the unknown state.
      }

      // Terminal: the signed transfer may still land. The button
      // degrades to a POST-only "Retry verification" — never re-signs.
      setUsdcSig(sig);
      setUsdcError(
        `${message} The payment may still be settling (${sig.slice(0, 8)}…). Use "Retry verification" — the subscription is claimed by this signature and can never be charged twice.`
      );
      setUsdcStatus("unknown");
    }
  }

  if (!open) return null;
  if (typeof document === "undefined") return null;

  const modal = (
    <div
      // z-[210] — above the left sidebar AND above MaxAIModal's z-[200]
      // family, so the storefront always wins the stacking contest.
      className="fixed inset-0 z-[210] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Badges and subscriptions"
    >
      {/* Backdrop — dim + blur so the tier cards get full attention.
          Ignored while a USDC transfer is confirming (see the Esc guard). */}
      <button
        type="button"
        aria-label="Close badges"
        onClick={() => {
          if (usdcStatus === "sending") return;
          onClose();
        }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
      />

      {/* Card frame — house ink-800 surface with the signature faint
          green ring, same shadow family as MaxAIModal's frame.
          max-h + overflow-y-auto: body scroll is locked while open, so
          the frame itself must scroll whenever it outgrows the viewport
          (short windows, or the sm:grid collapsing to one ~940px-tall
          column) — otherwise the header/CTAs clip off-screen with no
          way to reach them. rounded-3xl still clips scrolled content. */}
      <div
        className="relative w-full max-w-[680px] max-h-[calc(100dvh-2rem)] rounded-3xl border border-ink-600 bg-ink-800 overflow-y-auto overflow-x-hidden"
        style={{
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.22), 0 0 60px rgba(74, 222, 128, 0.08)",
        }}
      >
        {/* ── Header ─────────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-ink-700/60">
          <div>
            <h2 className="text-[18px] font-extrabold text-white tracking-tight">
              Badges &amp; Subscriptions
            </h2>
            <p className="mt-0.5 text-[13px] text-ink-300">
              Stand out everywhere on Sigma — org tiers earn 2× Diamond
              rewards.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={usdcStatus === "sending"}
            className="h-9 w-9 shrink-0 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 hover:border-green-500/55 text-ink-300 hover:text-white transition disabled:opacity-60"
          >
            <span className="text-[16px] leading-none font-bold">×</span>
          </button>
        </div>

        {/* ── Billing period ───────────────────────────────────────
            Monthly is the ONLY purchasable cadence: there is no yearly
            price anywhere, and src/lib/stripe.ts hard-rejects any price
            whose recurring interval isn't 1 month (a "working" yearly
            toggle would 503 at checkout). So the yearly half renders
            visibly, honestly dead — disabled + aria-disabled, with a
            "Soon" chip and a standing explainer — never a control that
            silently does nothing. */}
        <div className="px-6 pt-5 flex flex-col items-center gap-1.5">
          <div
            role="group"
            aria-label="Billing period"
            className="inline-flex items-center gap-1 p-1 rounded-full border border-white/10 bg-ink-900/70"
          >
            <span
              aria-current="true"
              className="h-7 px-3 inline-flex items-center rounded-full bg-white/10 text-white text-[11px] font-bold tracking-tight"
            >
              Monthly
            </span>
            <button
              type="button"
              disabled
              aria-disabled="true"
              title="Yearly billing isn't available yet"
              className="h-7 pl-3 pr-1.5 inline-flex items-center gap-1.5 rounded-full bg-transparent text-ink-500 text-[11px] font-bold tracking-tight opacity-60 cursor-not-allowed"
            >
              Save with yearly billing
              <span className="px-1.5 py-0.5 rounded-full border border-ink-600 text-[9px] uppercase tracking-wide leading-none text-ink-500">
                Soon
              </span>
            </button>
          </div>
          <p className="text-[10px] text-ink-500 text-center">
            Yearly coming soon — every tier bills monthly for now.
          </p>
        </div>

        {/* ── Tier cards — side by side, stacking on narrow ─────────
            One grammar per card: name + the REAL badge glyph, the price
            large with its muted USD cadence, the value line, the fine
            print, the CTA, then the entitlement list. Gold is the
            emphasised tier (solid white CTA); Matrix and Team Delta take
            the muted grey house ghost. No offer/discount chip — there is
            no promotional price data for these tiers. */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 px-6 pt-4 pb-5">
          {/* 1 · Matrix — personal $18/mo */}
          <div
            className={cn(
              "relative flex flex-col rounded-2xl border bg-ink-900/60 p-4",
              matrixStatus === "active"
                ? "border-green-400/60 shadow-[0_0_20px_-6px_rgba(74,222,128,0.45)]"
                : "border-white/10"
            )}
          >
            {/* Name row — the REAL hollow matrix-green seal, exactly the
                mark that renders next to the subscriber's name in feeds. */}
            <div className="flex items-center gap-2">
              <span
                className="text-green-400 leading-none"
                style={{
                  filter: "drop-shadow(0 0 6px rgba(74, 222, 128, 0.55))",
                }}
              >
                <HollowCheckSeal size={18} strokeWidth={2} />
              </span>
              <span className="text-[13px] font-semibold text-white tracking-tight">
                Matrix
              </span>
            </div>

            {/* Price — large, with the cadence muted on the same baseline. */}
            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-[32px] leading-none font-extrabold text-white tracking-tight tabular-nums">
                $18
              </span>
              <span className="text-[10px] font-semibold text-ink-500">
                USD/month
              </span>
            </div>

            <p className="mt-2.5 text-[12px] leading-snug text-ink-200 sm:min-h-[56px]">
              Personal verified badge — the hollow matrix-green seal next to
              your name, everywhere on Sigma.
            </p>

            <div className="mt-3">
              {matrixStatus === "active" ? (
                // Active ✓ — the viewer already holds this tier. In the
                // GRACE window the badge is still live (perk rule) but
                // the USDC rail stays open as a renew catch-up.
                <div className="space-y-2">
                  <span className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-green-400/60 bg-green-400/10 text-green-300 text-[13px] font-extrabold">
                    <Check size={14} strokeWidth={3} />
                    {graceRenewable ? "Active — grace" : "Active"}
                  </span>
                  {graceRenewable && (
                    <>
                      <p className="text-[10px] leading-snug text-yellow-300/90">
                        Payment missed — your badge stays through{" "}
                        {new Date(
                          matrixInfo!.currentPeriodEnd
                        ).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        })}
                        &apos;s grace day. Renew to keep it.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          void (usdcStatus === "unknown"
                            ? retryUsdcClaim()
                            : payWithUsdc())
                        }
                        disabled={
                          usdcStatus === "sending" ||
                          (usdcStatus === "idle" && !canPayUsdc)
                        }
                        className={cn(
                          BTN_SECONDARY,
                          usdcStatus === "sending"
                            ? "opacity-70 cursor-wait"
                            : usdcStatus === "idle" && !canPayUsdc
                              ? "opacity-40 cursor-not-allowed"
                              : ""
                        )}
                      >
                        {usdcStatus === "sending" ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            Confirming…
                          </>
                        ) : usdcStatus === "unknown" ? (
                          "Retry verification"
                        ) : (
                          <>
                            <Wallet size={13} strokeWidth={2.5} />
                            Renew with Sigma Wallet (USDC)
                          </>
                        )}
                      </button>
                      {usdcHint && usdcStatus === "idle" && (
                        <p className="text-[10px] leading-snug text-ink-500">
                          {usdcHint}
                        </p>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Referral — optional, per-purchase, always editable.
                      Prefilled with the signup referrer when one exists. */}
                  <ReferralField
                    prefill={prefillReferrer}
                    onValue={setMatrixReferral}
                  />
                  <button
                    type="button"
                    onClick={startMatrixCheckout}
                    disabled={
                      matrixStatus === "loading" || usdcStatus === "sending"
                    }
                    className={cn(
                      BTN_SECONDARY,
                      // Muted grey CTA — the non-emphasised tier idiom,
                      // one step brighter than the USDC ghost below it.
                      "bg-white/[0.12] hover:bg-white/[0.18] border-ink-600 text-[13px] font-extrabold",
                      matrixStatus === "loading"
                        ? "opacity-70 cursor-wait"
                        : usdcStatus === "sending"
                          ? "opacity-40 cursor-not-allowed"
                          : ""
                    )}
                  >
                    {matrixStatus === "loading" ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Redirecting…
                      </>
                    ) : (
                      "Get Matrix"
                    )}
                  </button>

                  {/* USDC rail — Sigma Wallet pays the same $18 on-chain.
                      "unknown" degrades to the POST-only retry (never
                      re-signs a broadcast transfer). */}
                  <button
                    type="button"
                    onClick={() =>
                      void (usdcStatus === "unknown"
                        ? retryUsdcClaim()
                        : payWithUsdc())
                    }
                    disabled={
                      usdcStatus === "sending" ||
                      matrixStatus === "loading" ||
                      (usdcStatus === "idle" && !canPayUsdc)
                    }
                    className={cn(
                      BTN_SECONDARY,
                      usdcStatus === "sending"
                        ? "opacity-70 cursor-wait"
                        : usdcStatus === "idle" && !canPayUsdc
                          ? "opacity-40 cursor-not-allowed"
                          : ""
                    )}
                  >
                    {usdcStatus === "sending" ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        Confirming…
                      </>
                    ) : usdcStatus === "unknown" ? (
                      "Retry verification"
                    ) : (
                      <>
                        <Wallet size={13} strokeWidth={2.5} />
                        Pay with Sigma Wallet (USDC)
                      </>
                    )}
                  </button>
                  {/* Exact payment-line copy (fix 4) — kept ATTACHED to
                      the USDC rail it describes (the other cards carry
                      it in the fine-print slot above their CTA); the
                      actionable state hints stay below it. */}
                  <p className="text-[10px] leading-snug text-ink-500">
                    {PAY_LINE}
                  </p>
                  {usdcHint && usdcStatus === "idle" && (
                    <p className="text-[10px] leading-snug text-yellow-300/80">
                      {usdcHint}
                    </p>
                  )}
                </div>
              )}
            </div>

            {(matrixError ?? usdcError) && (
              <p
                className="mt-2 text-[11px] leading-snug text-red-400"
                role="alert"
              >
                {matrixError ?? usdcError}
              </p>
            )}

            {/* Entitlements — no 2× row: the $18 personal tier is
                badge-only (locked product decision, subscriptionPerks.ts). */}
            <ul className="mt-4 pt-3.5 border-t border-white/10 space-y-2.5">
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Personal — no organization needed
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    Bought for your own account.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Card or Solana USDC
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    Stripe checkout, or pay from your Sigma Wallet.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Renews monthly
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    A missed payment keeps the badge through its grace day.
                  </span>
                </span>
              </li>
            </ul>
          </div>

          {/* 2 · Team Delta — $9 per member per month (org seat item).
              Fix 2 — Delta seats are only purchasable THROUGH a paid Gold
              org, so the card grays out until the viewer owns an ACTIVE
              one; with one, the CTA goes straight to the org dashboard's
              team section. */}
          <div
            className={cn(
              "relative flex flex-col rounded-2xl border border-white/10 bg-ink-900/60 p-4",
              goldOrg?.status !== "ACTIVE" && "opacity-55"
            )}
          >
            <div className="flex items-center gap-2">
              {/* The REAL Δ glyph from BadgeIcon — the amber mark ACTIVE
                  org members render next to their names in feeds. */}
              <span
                className="leading-none"
                style={{
                  filter: "drop-shadow(0 0 6px rgba(252, 211, 77, 0.45))",
                }}
              >
                <DeltaGlyph size={18} title="Team Delta badge" />
              </span>
              <span className="text-[13px] font-semibold text-white tracking-tight">
                Team Delta
              </span>
            </div>

            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-[32px] leading-none font-extrabold text-white tracking-tight tabular-nums">
                $9
              </span>
              <span className="text-[10px] font-semibold text-ink-500">
                USD/member/mo
              </span>
            </div>

            <p className="mt-2.5 text-[12px] leading-snug text-ink-200 sm:min-h-[56px]">
              Delta badges for every team member of your organization.
            </p>

            <p className="mt-2 text-[10px] leading-snug text-ink-500">
              {goldOrg?.status === "ACTIVE"
                ? PAY_LINE
                : "Requires an active Gold organization — add team members from your org dashboard."}
            </p>

            <div className="mt-3">
              {goldOrg?.status === "ACTIVE" ? (
                <Link
                  href={`/orgs/${goldOrg.slug}/dashboard`}
                  onClick={onClose}
                  className={cn(
                    BTN_SECONDARY,
                    "bg-white/[0.12] hover:bg-white/[0.18] border-ink-600 text-[13px] font-extrabold"
                  )}
                >
                  Manage your team
                </Link>
              ) : (
                <div
                  aria-disabled="true"
                  className="w-full h-10 inline-flex items-center justify-center rounded-xl bg-white/[0.04] border border-ink-700 text-ink-500 text-[12px] font-bold cursor-not-allowed"
                >
                  Requires Gold
                </div>
              )}
            </div>

            <ul className="mt-4 pt-3.5 border-t border-white/10 space-y-2.5">
              {/* Org-tier perk — Gold + Team Delta only (Matrix stays
                  badge-only per subscriptionPerks.ts). */}
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-green-400/50 inline-flex items-center justify-center text-green-300">
                  <DiamondGlyph size={9} glow={false} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-green-300">
                    2× Diamond rewards
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    Every active seat earns double Diamond Points.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Δ badge on every active member
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    Applied to each ACTIVE seat in your org.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Billed per seat
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    $9 per member on your organization&apos;s monthly invoice.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Managed from your org dashboard
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    Add or remove team members there.
                  </span>
                </span>
              </li>
            </ul>
          </div>

          {/* 3 · Gold — $99/mo organization base subscription. The
              emphasised tier: brighter surface, amber ring (it carries
              the FOR ORGANIZATIONS ribbon) and the solid white CTA. */}
          <div className="relative flex flex-col rounded-2xl border border-amber-400/35 bg-ink-800 p-4 shadow-[0_0_28px_-10px_rgba(251,191,36,0.35)]">
            <span className="absolute top-2.5 right-2.5 text-[9px] uppercase font-bold tracking-wide px-1.5 py-0.5 rounded-full border border-amber-400/60 text-amber-300 leading-none">
              For organizations
            </span>

            <div className="flex items-center gap-2">
              {/* The REAL gold check — same component feeds render for
                  owners + orgs on an ACTIVE $99 subscription. */}
              <span className="leading-none">
                <VerifiedCheck size={18} title="Gold checkmark" />
              </span>
              <span className="text-[13px] font-semibold text-white tracking-tight">
                Gold
              </span>
            </div>

            <div className="mt-3 flex items-baseline gap-1.5">
              <span className="text-[32px] leading-none font-extrabold text-white tracking-tight tabular-nums">
                $99
              </span>
              <span className="text-[10px] font-semibold text-ink-500">
                USD/month
              </span>
            </div>

            <p className="mt-2.5 text-[12px] leading-snug text-ink-200 sm:min-h-[56px]">
              Organization gold checkmark — the top-tier mark, for your org and
              its owner.
            </p>

            <p className="mt-2 text-[10px] leading-snug text-ink-500">
              {PAY_LINE}
            </p>

            <div className="mt-3 space-y-2">
              {/* Fix 1 — referral entry on Gold too. The value can't
                  ride the Link's navigation, so it's handed off via
                  sessionStorage and consumed (then cleared) by the
                  org dashboard's activation-card prefill. */}
              <ReferralField
                prefill={prefillReferrer}
                onValue={setGoldReferral}
              />
              <Link
                href="/orgs/new"
                onClick={() => {
                  const v = goldReferral.trim();
                  if (v) {
                    try {
                      sessionStorage.setItem("sigma:org-referral", v);
                    } catch {
                      /* storage blocked — the dashboard field stays editable */
                    }
                  }
                  onClose();
                }}
                className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-white/90 text-ink-900 text-[13px] font-extrabold tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px shadow-[0_10px_28px_-14px_rgba(255,255,255,0.55)]"
              >
                Create your org
              </Link>
            </div>

            <ul className="mt-4 pt-3.5 border-t border-white/10 space-y-2.5">
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-green-400/50 inline-flex items-center justify-center text-green-300">
                  <DiamondGlyph size={9} glow={false} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-green-300">
                    2× Diamond rewards
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    The org and its owner earn double Diamond Points.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Gold check on org and owner
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    The same mark renders on both profiles.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Unlocks Team Delta seats
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    $9 per member, added from your dashboard.
                  </span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-px h-4 w-4 shrink-0 rounded-full border border-ink-600 inline-flex items-center justify-center text-ink-300">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold leading-snug text-white">
                    Card or Solana USDC
                  </span>
                  <span className="block mt-0.5 text-[10px] leading-snug text-ink-500">
                    Checkout runs in the org flow.
                  </span>
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* ── Footer — secondary path to org management ───────────── */}
        <div className="px-6 pb-5 flex flex-col items-center gap-1.5">
          <p className="text-[11px] text-ink-500 text-center">
            Gold and Team Delta check out in the org flow — card or USDC.
          </p>
          <Link
            href="/orgs"
            onClick={onClose}
            className="text-[12px] font-semibold text-ink-400 hover:text-green-300 transition-colors"
          >
            Manage your organizations →
          </Link>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

/* ── TierCard ──────────────────────────────────────────────────────
 * One subscription tier: badge preview well on top, name + price line,
 * one-line pitch, the 2× Diamond chip on the org tiers (Gold + Team
 * Delta — Matrix is badge-only), then the CTA. All three cards share
 * the exact same skeleton so nothing but the badge, price, perk chip
 * and CTA differentiates them. */
function TierCard({
  name,
  price,
  per,
  tag,
  active = false,
  multiplier = false,
  preview,
  blurb,
  cta,
  error,
  disabled = false,
  note,
}: {
  name: string;
  price: string;
  /** Billing cadence suffix rendered after the price — "/mo" etc. */
  per: string;
  /** Optional corner tag, e.g. "For organizations" on Gold. */
  tag?: string;
  /** Green ring treatment when the viewer already holds this tier. */
  active?: boolean;
  /** Renders the 2× Diamond rewards chip — org tiers only (Gold +
   *  Team Delta). Matrix stays badge-only per subscriptionPerks.ts. */
  multiplier?: boolean;
  /** Grayed-out presentation (Team Delta without an ACTIVE Gold org) —
   *  reduced opacity, the caller supplies a non-interactive cta. */
  disabled?: boolean;
  /** Small standing line under the CTA — the payment-line copy, or the
   *  disabled explainer. */
  note?: string;
  preview: React.ReactNode;
  blurb: string;
  cta: React.ReactNode;
  /** Inline error line under the CTA (Matrix checkout failures). */
  error?: string | null;
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col rounded-2xl border bg-ink-900/60 p-4",
        active
          ? "border-green-400/60 shadow-[0_0_20px_-6px_rgba(74,222,128,0.45)]"
          : "border-ink-700",
        disabled && "opacity-55"
      )}
    >
      {tag && (
        <span className="absolute top-2.5 right-2.5 text-[9px] uppercase font-bold tracking-wide px-1.5 py-0.5 rounded-full border border-amber-400/60 text-amber-300 leading-none">
          {tag}
        </span>
      )}

      {/* Badge preview well — the real component, on the same dark
          surface a feed row provides, so the buy decision is made on
          the true artifact. */}
      <div className="h-16 rounded-xl bg-ink-900 border border-ink-700/60 flex items-center justify-center">
        {preview}
      </div>

      <div className="mt-3">
        <div className="text-[14px] font-extrabold text-white tracking-tight">
          {name}
        </div>
        <div className="mt-0.5 flex items-baseline gap-1">
          <span className="text-[18px] font-extrabold text-green-400 tabular-nums">
            {price}
          </span>
          <span className="text-[11px] font-semibold text-ink-400">{per}</span>
        </div>
      </div>

      <p className="mt-1.5 text-[12px] leading-snug text-ink-300 flex-1">
        {blurb}
      </p>

      {/* Org-tier perk chip — Gold + Team Delta only. Matrix renders no
          chip: the $18 tier is badge-only (no Diamond multiplier). */}
      {multiplier && (
        <span className="mt-3 inline-flex items-center gap-1.5 self-start px-2 py-1 rounded-full border border-green-400/50 bg-green-400/10 text-green-300 text-[11px] font-bold">
          <DiamondGlyph size={12} glow={false} />
          2× Diamond rewards
        </span>
      )}

      <div className="mt-3">{cta}</div>

      {note && (
        <p className="mt-2 text-[10px] leading-snug text-ink-500">{note}</p>
      )}

      {error && (
        <p className="mt-2 text-[11px] leading-snug text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/* ── ReferralField ─────────────────────────────────────────────────
 * The per-card purchase-time referral entry (code or @handle): owns its
 * own value + debounced /api/referrals/validate check, seeds once from
 * the signup-referrer prefill, and reports the raw value upward via
 * onValue for the card's checkout flow (Matrix rails / the Gold
 * sessionStorage handoff). */
function ReferralField({
  prefill,
  onValue,
}: {
  /** Signup referrer username (no @) — seeded once into an untouched field. */
  prefill: string | null;
  onValue: (value: string) => void;
}) {
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<
    "idle" | "checking" | "valid" | "invalid" | "self"
  >("idle");
  const [who, setWho] = useState<string | null>(null);
  const [fromPrefill, setFromPrefill] = useState(false);

  // Seed from the signup referrer once — never clobber typed input.
  useEffect(() => {
    if (!prefill || touched || value.trim()) return;
    const v = `@${prefill}`;
    setValue(v);
    onValue(v);
    setState("valid");
    setWho(prefill);
    setFromPrefill(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  // Debounced live validation of hand-typed entries.
  useEffect(() => {
    const v = value.trim();
    if (!v) {
      setState("idle");
      setWho(null);
      return;
    }
    if (fromPrefill) return; // prefill arrives pre-validated
    setState("checking");
    const t = setTimeout(() => {
      fetch(`/api/referrals/validate?ref=${encodeURIComponent(v)}`)
        .then(async (r) => {
          if (r.ok) {
            const data = (await r.json()) as {
              referrer?: { username?: string } | null;
            };
            if (data.referrer?.username) {
              setState("valid");
              setWho(data.referrer.username);
              return;
            }
          }
          setState(r.status === 400 ? "self" : "invalid");
          setWho(null);
        })
        .catch(() => {
          // Network blip — leave it unvalidated rather than scary-red;
          // the server re-validates at checkout anyway.
          setState("idle");
        });
    }, 450);
    return () => clearTimeout(t);
  }, [value, fromPrefill]);

  return (
    <div>
      <input
        type="text"
        value={value}
        onChange={(e) => {
          setTouched(true);
          setFromPrefill(false);
          setValue(e.target.value);
          onValue(e.target.value);
        }}
        placeholder="Referral code or @handle (optional)"
        spellCheck={false}
        autoComplete="off"
        className={cn(
          "w-full h-8 rounded-lg border bg-ink-900/60 px-2.5 text-[11px] text-white placeholder:text-ink-600 outline-none transition",
          state === "invalid" || state === "self"
            ? "border-red-500/50 focus:border-red-400"
            : state === "valid"
              ? "border-green-400/40 focus:border-green-400/70"
              : "border-ink-700 focus:border-green-400/50"
        )}
      />
      {state !== "idle" && (
        <p
          className={cn(
            "mt-1 text-[10px] leading-snug",
            state === "valid"
              ? "text-green-300/90"
              : state === "checking"
                ? "text-ink-500"
                : "text-red-400"
          )}
        >
          {state === "checking"
            ? "Checking…"
            : state === "valid"
              ? `✓ Referred by @${who}${fromPrefill ? " (your signup referrer — editable)" : ""}`
              : state === "self"
                ? "That's you — name someone else."
                : "Unknown referral code or @handle."}
        </p>
      )}
    </div>
  );
}
