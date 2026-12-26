"use client";

// The $18 Matrix plan, bought: by card on Stripe's page, or in USDC from the
// Sigma wallet. Lifted out of BadgesModal as it stood, so the two places that
// sell the plan (that storefront, and the phone's dashboard in
// rewards/phone/Matrix.tsx) can never pay for it two different ways. The
// header of BadgesModal ("CTA wiring") describes the calls and their answers.
//
// It also carries what the one status read says about the viewer's gold check
// and Delta seat, which the storefront's other two tiers show.

import { useEffect, useMemo, useRef, useState } from "react";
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
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { priceUsd } from "@/lib/pricing";
import { keepPayment, keptPayment } from "./matrixPayment";

/** Matrix CTA lifecycle. "active" is sticky for the session once the
 *  status endpoint (or a checkout 409 / verified USDC payment) confirms
 *  the viewer holds the subscription — reopening the modal keeps
 *  showing "Active ✓" instead of re-offering checkout. */
export type MatrixStatus = "idle" | "loading" | "active";

/** USDC CTA lifecycle. "unknown" is the post-broadcast terminal state —
 *  the transfer MAY have landed, so the button degrades to a POST-only
 *  "Retry verification" (never re-signs; see WithdrawModal precedent). */
export type UsdcStatus = "idle" | "sending" | "unknown";

/** Displayed/gating price for the Matrix tier — the server quotes the
 *  canonical amount on GET, this is only the pre-flight balance gate. */
export const MATRIX_USD = priceUsd("membershipMonthly", "web");

/** Same fee constants as WithdrawModal — conservative SOL floor for an
 *  SPL transfer's network fee, and ATA rent when the treasury token
 *  account needs creating (paid by the sender). */
const USDC_FEE_FLOOR_SOL = 0.00001;
const ATA_RENT_SOL = 0.00204;

/** Hard ceiling on confirmation wait — belt-and-suspenders on top of
 *  the lastValidBlockHeight bound so the spinner can't spin forever. */
const CONFIRM_TIMEOUT_MS = 90_000;

/** How far past its last block a payment has to be before a chain that does not
 *  have it is believed: about a minute, for a reader that lags. */
const BLOCKS_PAST = 150;

export function useMatrixPlan({
  open,
  demo,
  renews = false,
  phone = false,
}: {
  /** Whoever sells it is on screen: a stale error is cleared and the viewer's
   *  standing read once, each time this turns true. */
  open: boolean;
  /** Dev-preview only (/badges-preview): no reads. */
  demo?: { goldOrg: { slug: string; status: string } | null };
  /** The viewer holds the plan, pays it from their balance, and is about to
   *  pay the next month of it: the server adds the month to the row it has. */
  renews?: boolean;
  /** Sold on the phone's dashboard: its checkout comes back there, and a
   *  payment that has left is kept until it is settled (matrixPayment.ts). */
  phone?: boolean;
}) {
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
  // via /api/referrals/validate. ONE shared field above the tier stack
  // (it was previously duplicated per purchasable card, which is what
  // knocked the CTAs out of alignment): the value rides both Matrix
  // rails, and survives the /orgs/new handoff via sessionStorage
  // (consumed + cleared by the org dashboard's activation card prefill).
  const [referral, setReferral] = useState("");
  // Signup referrer username — the ReferralFields' shared prefill.
  const [prefillReferrer, setPrefillReferrer] = useState<string | null>(null);
  // The viewer's owned org (ACTIVE|PAST_DUE) — drives the Delta card's
  // gray-out (fix 2): Delta is purchasable only through a PAID org.
  const [goldOrg, setGoldOrg] = useState<{
    slug: string;
    status: string;
  } | null>(demo ? demo.goldOrg : null);
  // The viewer's PAID Δ seat, from the same status fetch. Present only
  // for an ACTIVE membership in an ACTIVE org (the endpoint's own
  // where-clause), which is precisely when badges.ts grants the DELTA
  // badge — so a non-null value here means the Δ is live on their name
  // right now. Independent of goldOrg: the endpoint's goldOrg is
  // owner-only, and a seat holder is usually not the owner.
  const [deltaSeat, setDeltaSeat] = useState<{
    slug: string;
    name: string;
  } | null>(null);

  const wallet = useSigmaWallet();
  // Same connection recipe as the trade path / WithdrawModal.
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
    []
  );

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
            deltaSeat?: { slug: string; name: string } | null;
          } | null
        ) => {
          if (cancelled || !data) return;
          if (data.goldOrg) {
            setGoldOrg({ slug: data.goldOrg.slug, status: data.goldOrg.status });
          }
          if (data.deltaSeat) {
            setDeltaSeat({
              slug: data.deltaSeat.slug,
              name: data.deltaSeat.name,
            });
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
      .catch(() => {
        // Degrades to the idle storefront; the checkout's own 409 still
        // catches an active subscription (see the note above).
      });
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
      .catch(() => {
        // An optional prefill: the referral field starts empty.
      });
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
        body: JSON.stringify({
          referral: referral.trim() || null,
          ...(phone ? { from: "dashboard" } : {}),
        }),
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
      if (res.status === 401) {
        // Signed out — say so instead of "please try again", which would
        // send the viewer round the same failing loop.
        setMatrixStatus("idle");
        setMatrixError("Sign in to subscribe.");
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
  // time, mirroring WithdrawModal's CTA copy. EVERY disabled state gets
  // a reason, including the signed-out one: a greyed-out button with no
  // explanation is a dead control. Kept to a single 200px line so the
  // rail stays inside the 148px band the three cards share.
  const usdcHint = !walletConnected
    ? "Connect your wallet to pay in USDC."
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
        referral: referral.trim() || null,
      }),
    });
    if (res.status === 409) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      // ONLY ALREADY_SUBSCRIBED (a live Stripe sub) means "you're active".
      // Every other 409 — SIGNATURE_ALREADY_USED, which the replay guard
      // also answers when its own DB write blips (it fails closed) — is
      // NOT a subscription: it used to flip the card to Active and drop
      // the Retry-verification state while no Subscription row existed.
      // Throw so the caller lands in the "unknown → retry" state.
      if (data?.error === "ALREADY_SUBSCRIBED") {
        setUsdcStatus("idle");
        setMatrixStatus("active");
        return;
      }
      throw new Error(
        data?.error === "SIGNATURE_ALREADY_USED"
          ? "This payment couldn't be recorded yet."
          : "The server couldn't record the payment."
      );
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

  /** The phone's way out of "unknown": it asks the chain first. A payment the
   *  chain does not have and can no longer take was never made, so the plan is
   *  for sale again; any other is claimed as above, which never re-signs. */
  const lastBlock = useRef<number | null>(null);
  const settling = useRef(false);
  async function settleUsdc() {
    if (usdcStatus !== "unknown" || !usdcSig || settling.current) return;
    settling.current = true;
    try {
      const past =
        lastBlock.current !== null &&
        (await connection.getBlockHeight("confirmed")) >
          lastBlock.current + BLOCKS_PAST;
      const { value } = await connection.getSignatureStatuses([usdcSig], {
        searchTransactionHistory: true,
      });
      if (value[0]?.err || (past && value[0] === null)) {
        setUsdcSig(null);
        setUsdcError("Nothing was charged.");
        setUsdcStatus("idle");
        return;
      }
    } catch {
      // The chain did not answer: the server is asked all the same.
    } finally {
      settling.current = false;
    }
    await retryUsdcClaim();
  }

  // One that a closed page left behind is taken up again.
  useEffect(() => {
    if (!phone || !wallet.address || usdcStatus !== "idle") return;
    const left = keptPayment(wallet.address);
    if (!left) return;
    lastBlock.current = left.lastBlock;
    setUsdcSig(left.signature);
    setUsdcStatus("unknown");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, wallet.address]);
  // Settled either way, there is nothing left to keep.
  const before = useRef(usdcStatus);
  useEffect(() => {
    if (phone && before.current !== "idle" && usdcStatus === "idle") {
      keepPayment(null);
    }
    before.current = usdcStatus;
  }, [phone, usdcStatus]);

  /** Full USDC flow: GET params → build + sign + send the SPL transfer
   *  via the Sigma Wallet bridge → confirm → POST the signature. Also
   *  the grace-window RENEW action (see graceRenewable). */
  async function payWithUsdc() {
    if (matrixStatus !== "idle" && !graceRenewable && !renews) return;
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
            "This payment can't go through from this wallet right now. Nothing was charged — try again shortly, or contact support."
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
          "This payment can't go through from this wallet right now. Nothing was charged — try again shortly, or contact support."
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
      lastBlock.current = blockhash.lastValidBlockHeight;
      if (phone) {
        keepPayment({
          signature: sentSig,
          wallet: sender,
          lastBlock: blockhash.lastValidBlockHeight,
        });
      }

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

  return {
    matrixStatus,
    matrixError,
    matrixInfo,
    usdcStatus,
    usdcError,
    referral,
    setReferral,
    prefillReferrer,
    goldOrg,
    deltaSeat,
    wallet,
    graceRenewable,
    canPayUsdc,
    usdcHint,
    startMatrixCheckout,
    payWithUsdc,
    retryUsdcClaim,
    settleUsdc,
  };
}
