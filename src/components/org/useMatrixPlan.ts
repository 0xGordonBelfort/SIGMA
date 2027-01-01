"use client";

// The $18 Matrix plan, bought: by card on Stripe's page, or in USDC from the
// Sigma wallet. Lifted out of BadgesModal as it stood, so the two places that
// sell the plan (that storefront, and the phone's dashboard in
// rewards/phone/Matrix.tsx) can never pay for it two different ways. The
// header of BadgesModal ("CTA wiring") describes the calls and their answers.
//
// It also carries what the one status read says about the viewer's gold check
// and Delta seat, which the storefront's other two tiers show.

import { useEffect, useRef, useState } from "react";
import type { KeptPayment } from "@/lib/payments/keptPayment";
import { signUsdc } from "@/lib/payments/signPayment";
import { useWalletPayment } from "@/lib/payments/useWalletPayment";
import { NotOn, NotPaid, WALLET_LOADING } from "@/lib/payments/walletPayment";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { getConnection } from "@/lib/solanaConfig";
import { priceUsd } from "@/lib/pricing";
import { MATRIX, keptPayment } from "./matrixPayment";

/** Matrix CTA lifecycle. "active" is sticky for the session once the
 *  status endpoint (or a checkout 409 / verified USDC payment) confirms
 *  the viewer holds the subscription — reopening the modal keeps
 *  showing "Active ✓" instead of re-offering checkout. */
export type MatrixStatus = "idle" | "loading" | "active";

/** USDC CTA lifecycle. "unknown": paid and not on the account yet, whenever
 *  that was. The button is "Finish" then: it only asks the server again, and
 *  never signs or pays. */
export type UsdcStatus = "idle" | "sending" | "unknown";

/** The Matrix tier's price as it is shown until the server says otherwise: a
 *  payment is never signed for more than was on the screen. */
export const MATRIX_USD = priceUsd("membershipMonthly", "web");

/** What a payment is claimed with: as it stood when it was made. */
interface Bought {
  referral: string | null;
  quote: string | null;
}

/** Paid from the balance by somebody whose card took over in between: the server
 *  takes the payment once that plan has ended, and not before. */
export const BY_CARD = "Your card already pays for this plan, so this payment wasn't used. It's kept for when the card plan ends.";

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
  /** Sold on the phone's dashboard: its checkout comes back there. */
  phone?: boolean;
}) {
  const [status, setMatrixStatus] = useState<MatrixStatus>("idle");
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
  /** What the USDC rail asks for, as far as the screen knows. */
  const [price, setPrice] = useState(MATRIX_USD);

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
  // One kept the old way is taken up first (matrixPayment.ts).
  useEffect(() => void keptPayment(), []);
  /** The card pays for the plan: a payment from the balance waits for that to end, and
   *  is not asked after again until whoever sells it is opened anew. */
  const waits = useRef(false);
  const payment = useWalletPayment<Bought, void>({
    what: MATRIX,
    wallet: wallet.address,
    // One month at a time: until the host has read the plan again it is still due.
    open: open || renews,
    record: claimUsdcPayment,
    onPaid: () => {
      setMatrixStatus("active");
      // A grace-window renewal just cleared the arrears — reflect it so
      // the yellow nudge disappears without a refetch.
      setMatrixInfo((i) => (i ? { ...i, status: "ACTIVE" } : i));
      void wallet.refresh();
    },
  });
  const usdcStatus: UsdcStatus = payment.busy ? "sending" : payment.kept ? "unknown" : "idle";
  const matrixStatus: MatrixStatus = payment.paid ? "active" : status;

  // Clear transient state on each open: a stale error shouldn't greet
  // the user next time, and an in-flight "loading" (user navigated
  // back from Stripe via bfcache) should re-offer the button. The
  // sticky "active" state survives on purpose, and so does a payment
  // that has left the wallet (useWalletPayment).
  useEffect(() => {
    if (!open) return;
    setMatrixError(null);
    setMatrixStatus((s) => (s === "loading" ? "idle" : s));
    waits.current = false;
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
    // Not beside a payment from the balance that is still to be put on the account.
    if (matrixStatus !== "idle" || usdcStatus !== "idle") return;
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
          // Back to where it was started: the settings have their own way home.
          ...(phone && !window.location.pathname.startsWith("/settings") ? { from: "dashboard" } : {}),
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
    wallet.usdcBalance < price;
  // Paid once is paid: a renewal is not for sale again until it is due again.
  const canPayUsdc = walletConnected && signerReady && !usdcShort && !payment.paid;

  // Disabled-state hint under the USDC button — one honest reason at a
  // time, mirroring WithdrawModal's CTA copy. EVERY disabled state gets
  // a reason, including the signed-out one: a greyed-out button with no
  // explanation is a dead control. Kept to a single 200px line so the
  // rail stays inside the 148px band the three cards share.
  const usdcHint = !walletConnected
    ? "Connect your wallet to pay in USDC."
    : !signerReady
      ? WALLET_LOADING
      : usdcShort
        ? `Not enough USDC — $${price} needed in your Sigma Wallet.`
        : null;

  /** Phase 2 of the USDC flow: hand the payment to the server for on-chain
   *  verification, as it was made. Idempotent server-side (keyed on the
   *  signature), so this can be asked as often as it takes. */
  async function claimUsdcPayment(kept: KeptPayment<Bought>): Promise<void> {
    const res = await fetch("/api/subscriptions/solana/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signature: kept.signature, walletAddress: kept.wallet, ...kept.bought }),
    });
    if (res.ok) return;
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    // A live card plan, begun since this was paid. They have the plan, and not by this
    // payment: the server has written it nowhere, and takes it once the card's has ended.
    if (data?.error === "ALREADY_SUBSCRIBED") {
      waits.current = true;
      setMatrixStatus("active");
      throw new NotOn(BY_CARD);
    }
    throw new Error(data?.error ?? `HTTP ${res.status}`);
  }

  /** The phone's way out of "unknown": it asks again by itself. */
  async function settleUsdc() {
    if (!waits.current) await payment.finish();
  }

  /** Full USDC flow: GET the terms → build + sign the SPL transfer via the Sigma Wallet
   *  bridge → send it and follow it to its end → POST it (lib/payments/walletPayment.ts).
   *  Also the grace-window RENEW action (see graceRenewable). `shown` is the price on the
   *  screen that calls this. */
  async function payWithUsdc(shown = MATRIX_USD) {
    if (matrixStatus !== "idle" && !graceRenewable && !renews) return;
    setMatrixError(null);
    await payment.pay(async () => {
      const res = await fetch("/api/subscriptions/solana/create");
      if (res.status === 409) {
        // The card pays for it: there is nothing to pay.
        setMatrixStatus("active");
        return null;
      }
      if (res.status === 401) throw new NotPaid("Sign in to subscribe.");
      const init = (await res.json().catch(() => null)) as {
        destination: string;
        mint: string;
        amountAtomic: number;
        payFrom?: string[];
        quote?: string | null;
      } | null;
      if (!res.ok || !init) throw new NotPaid("This can't be paid from your balance right now. Nothing was charged.");
      const bought = { referral: referral.trim() || null, quote: init.quote ?? null };
      return signUsdc(
        { connection: getConnection(), wallet, signer: readWindowSigner(), payFrom: init.payFrom, shown, show: setPrice, bought },
        init.mint,
        [init]
      );
    });
  }

  return {
    matrixStatus,
    matrixError,
    matrixInfo,
    usdcStatus,
    usdcError: payment.said,
    price,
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
    retryUsdcClaim: payment.finish,
    settleUsdc,
  };
}
