"use client";

// Badges & Subscriptions modal — Sigma's three paid tiers, opened from
// the left rail's Organizations tile (the hollow green seal in the
// bottom-left utility group).
//
// ── TIER ORDER (founder-locked, TOP TO BOTTOM — do not re-sort) ───────
//
//   1. $18  Matrix              content subscriptions · the unified
//                               referral system, covering BOTH
//                               subscriptions and volume · the
//                               matrix-green check
//   2. $99  Organization        team Delta badges
//           gold check
//   3. $9   Delta               the unified referral system, AND the
//                               lower 1,000-diamond Vault scan cost.
//                               SOLD ONLY THROUGH A $99 GOLD CHECK — a
//                               viewer who neither owns a gold check NOR
//                               already holds a seat sees the tier locked
//                               with the reason spelled out in words,
//                               never a bare greyed-out button. A viewer
//                               who HOLDS a seat is never shown the lock:
//                               see the deltaSeat branch below.
//
// ── THE COPY MUST MATCH WHAT THE SERVER HONOURS ──────────────────────
// Two sibling workstreams own the enforcement; this file only describes
// it, so these two rules are the contract between us:
//   • referral access  = $18 Matrix OR $9 Delta. NOT the gold check on
//     its own — the Gold card must not advertise referrals.
//     (src/lib/referralProgram.ts REFERRAL_ENTITLEMENT_BADGE_KINDS)
//   • Vault scan cost  = 500 (gold check) / 1,000 (Delta or Matrix) /
//     2,000 (free).       (src/lib/diamonds/vault.ts)
//
// ── REMOVED CLAIM: "Max AI co-pilot in Live Spaces" ($18 Matrix) ──────
// The Matrix tier used to sell this. NO SERVER GATE EXISTS for it:
//   • src/app/api/streams/route.ts accepts `coPilotEnabled` from ANY
//     authenticated host (plain `z.boolean()` in the create schema) and
//     writes it straight through — no badge / subscription check.
//   • src/app/api/streams/[id]/copilot/route.ts is HOST-ONLY (creator or
//     on-stage host) with no tier check at all.
//   • src/lib/max/bot-lifecycle has no entitlement check either.
// A free host already has the co-pilot, so charging $18/mo for it was
// the storefront promising an entitlement the product does not withhold.
// Every OTHER Matrix line here is server-backed and was kept:
//   Run paid content subscriptions → canEnableCreatorSubs, 403
//     NOT_ENTITLED (src/app/api/creator-subs/settings/route.ts)
//   Matrix check beside your name  → src/lib/badges.ts GREEN_MATRIX
//   Unified referral system        → referralProgram.ts (above)
//   Vault scans at 1,000           → vault.ts (above)
// If the product DOES want co-pilot to be a paid perk, the fix is on the
// write path — gate it in the two stream routes above off the badges the
// server already computes (getBadgesForUser), never a second hand-rolled
// subscription query — and only then does the line come back here.
// The superseded "flat $7/$19 manual-claim referral" model is DEAD; do
// not reintroduce a per-referral dollar figure here. No percentage is
// quoted anywhere in this file because no percentage was specified —
// inventing one on a money surface is worse than saying less.
//
// ── THE REPEATING BASELINE (measured, not eyeballed) ─────────────────
// The founder called the alignment out specifically, so the rhythm is
// encoded in fixed bands instead of ad-hoc margins. Every tier is the
// SAME two-column skeleton (TierRow): a spec column plus a 200px CTA
// rail, with these offsets from the card's content box:
//
//     y=  0px   name band      h-6            (24px)
//     y= 30px   RAIL: primary CTA, h-10       ← one left edge, one
//     y= 32px   price band     h-9   (36px)     width, one height, one
//     y= 76px   benefit band   min-h-[52px]     top offset, all 3 cards
//
// 24 + 8 + 36 + 8 = 76, and the rail's 30px top centres the primary CTA
// on the price band. The spec column carries min-h-[148px] so the three
// cards keep equal heights while every rail stays under that ceiling.
// Change a band and all three tiers move together — that is the point.
//
// The 2× Diamond rewards multiplier is an ORG-tier perk: the gold check
// and Delta seats wear the "2×" row; Matrix deliberately does NOT — the
// $18/mo tier is badge + access, not a multiplier (product decision,
// badge-billing phase 1, matching src/lib/subscriptionPerks.ts).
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
// CURRENT STATE IS SHOWN HONESTLY. A tier the viewer already holds never
// re-offers itself: Matrix flips to "Active", an owned gold check swaps
// "Create your org" for "Manage organization" (or a "Past due" state
// that links at billing), and a HELD Δ seat flips the $9 tier to
// "Active / Your seat" instead of the lock. Nothing here implies access
// the server would refuse — and nothing hides access the viewer already
// paid for.
//
// ── THE Δ-SEAT HOLDER (why `deltaSeat` is read here) ──────────────────
// `goldOrg` from /api/me/subscriptions is OWNER-ONLY (its query is
// `where: { ownerId: user.id }`). A $9/mo seat HOLDER who is not the
// owner therefore has goldOrg === null, and reading only goldOrg used to
// drop them into the locked branch: "Gold check required", plus an
// invitation to buy the $99 tier they do not need. That is a paying user
// being told their tier is locked. The same endpoint already returns
// `deltaSeat` (route.ts: `deltaSeat: seat?.organization ?? null`,
// resolved from an ACTIVE OrganizationMember in an ACTIVE org — live by
// construction, exactly the condition src/lib/badges.ts grants the DELTA
// badge on), and the wallet panel's Membership tab already renders it.
// So the storefront reads it too, from the SAME single status fetch — no
// extra query.
//
// ⚠ NOT REPRESENTED IN THIS PAYLOAD: founder-granted PLATFORM_DELTA.
// /api/me/subscriptions queries exactly three things — the GREEN_MATRIX
// Subscription, the owned Organization, and the OrganizationMember seat.
// A platform Δ is none of them (src/lib/badges.ts sources it from the
// platform-delta grant rows), so a founder-granted holder still lands in
// the locked branch here. Their real standing also differs from a paid
// seat's — src/lib/diamonds/vault.ts DOES count PLATFORM_DELTA for the
// 1,000-diamond scan, while REFERRAL_ENTITLEMENT_BADGE_KINDS in
// src/lib/referralProgram.ts deliberately EXCLUDES it — so this file
// cannot honestly fold them into the seat branch. Fixing it means the
// endpoint exposing the grant (or the modal reading badges); flagged,
// not guessed.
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
//   • Gold + Delta → /orgs/new (the create-org flow already prices the
//     $99 base + $9 seats, and its dashboard checkout takes card OR
//     USDC), with a "Manage your organizations" footer link to /orgs.
//   • Referral entry is ONE shared field above the stack. It used to be
//     duplicated inside each purchasable card, which is exactly what
//     pushed the three CTAs to three different heights. The single value
//     still rides both handoffs it always did: the Matrix checkout /
//     verify request bodies, and the sessionStorage key the org
//     dashboard's activation card consumes.

import { useEffect, useMemo, useRef, useState } from "react";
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
import { Loader2, Check, Wallet, Lock } from "lucide-react";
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
  /** "modal" (default) = the portalled full-viewport storefront every
   *  existing call site gets. "inline" = chrome-less body for the Docking
   *  Station: no portal, no overlay, no backdrop, no frame, no scroll lock
   *  and no ✕ (DockTakeoverFrame supplies the label and the close). ONE
   *  body, two wrappers — the same seam PurchaseDexBoostsModal uses, so a
   *  docked copy can never drift from the modal. */
  variant?: "modal" | "inline";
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
/** The org tier's emphasised CTA — solid white, the same recipe the org
 *  flow's own primary wears. Same 40px height as every other rail CTA. */
const BTN_WHITE =
  "w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-white/90 text-ink-900 text-[13px] font-extrabold tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px shadow-[0_10px_28px_-14px_rgba(255,255,255,0.55)]";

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
/** The two org-tier prices, read from the SAME single source of truth
 *  (src/lib/pricing.ts) rather than typed as strings — that file's whole
 *  contract is that no surface hard-codes "$18" / "$99" / "$9". Web
 *  prices deliberately: this modal is the desktop/web storefront and the
 *  store-fee markup only applies inside the native wrappers. */
const ORG_BASE_USD = priceUsd("orgBaseMonthly", "web");
const ORG_SEAT_USD = priceUsd("orgPerSeatMonthly", "web");

/** Same fee constants as WithdrawModal — conservative SOL floor for an
 *  SPL transfer's network fee, and ATA rent when the treasury token
 *  account needs creating (paid by the sender). */
const USDC_FEE_FLOOR_SOL = 0.00001;
const ATA_RENT_SOL = 0.00204;

/** Hard ceiling on confirmation wait — belt-and-suspenders on top of
 *  the lastValidBlockHeight bound so the spinner can't spin forever. */
const CONFIRM_TIMEOUT_MS = 90_000;

export function BadgesModal({
  open,
  onClose,
  demo,
  variant = "modal",
}: BadgesModalProps) {
  const inline = variant === "inline";
  // False through SSR *and* the first client render, true from the first
  // commit on — the flag the portal branch waits for (see the guard above
  // `return inline ? modal : createPortal(...)`). A `typeof document` check
  // cannot do this job: it is already true during hydration.
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => setPortalReady(true), []);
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

  // The $99 gold check tier, so the locked $9 Delta tier below it has a
  // real place to send the viewer (scroll into view + a 1.5s ring flash)
  // instead of a disabled button that goes nowhere.
  const goldCardRef = useRef<HTMLDivElement | null>(null);
  const [goldPulse, setGoldPulse] = useState(false);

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
    // Docked, this panel is just a column of the page — locking body scroll
    // from inside it would freeze the whole app behind a side panel.
    if (inline) return () => window.removeEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose, usdcStatus, inline]);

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
        body: JSON.stringify({ referral: referral.trim() || null }),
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
  // The PORTAL branch (below) renders into document.body, which no server
  // pass ever emits. `typeof document === "undefined"` made the server drop
  // the modal and the very first client render mount it — a hydration
  // mismatch that makes React throw away the streamed HTML for the WHOLE
  // page and re-render it on the client. Any route that server-renders this
  // modal already open hits it: /renew does exactly that (RenewClient
  // mounts <BadgesModal open />), as does /badges-preview. Deferring to a
  // post-mount flag makes server and first client render agree on null, and
  // the portal opens on the commit right after.
  //
  // Docked (`inline`) there is no portal — it renders in place — so that
  // path keeps its server HTML rather than blanking the dock column for a
  // frame.
  if (!inline && !portalReady) return null;

  /* ── Derived tier standing — the honest view of what the viewer holds ──
   * ACTIVE is the ONLY gold-check state that unlocks $9 Delta seats: a
   * PAST_DUE org has no live gold check, so Delta stays locked and says
   * so. Implying otherwise would offer access the org checkout refuses. */
  const goldActive = goldOrg?.status === "ACTIVE";
  const goldPastDue = goldOrg?.status === "PAST_DUE";

  /* A HELD Δ seat outranks every gold-check state on the Delta row: the
   * badge is already on the viewer's name, so the row reports standing
   * rather than selling. `deltaSeatOwned` is the case where the seat is
   * in the viewer's OWN active org — only then may the CTA point at
   * /orgs/[slug]/dashboard, which server-side does
   * `if (org.ownerId !== me.id) notFound()`. Sending a plain member
   * there would be a dead control that 404s, so members go to the org's
   * public page (/orgs/[slug]) — the one org surface they can reach. */
  const deltaSeatOwned =
    !!deltaSeat && goldActive && goldOrg?.slug === deltaSeat.slug;

  /** The locked Delta tier's escape hatch: scroll the $99 gold check tier
   *  (directly above it) into view and flash its ring. A real action with
   *  visible feedback — the alternative, a disabled button with nothing
   *  to press, is the dead control this replaces. */
  function revealGoldTier() {
    goldCardRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    setGoldPulse(true);
    window.setTimeout(() => setGoldPulse(false), 1500);
  }

  const modal = (
    <div
      // z-[210] — above the left sidebar AND above MaxAIModal's z-[200]
      // family, so the storefront always wins the stacking contest.
      className={
        inline
          ? "h-full w-full"
          : "fixed inset-0 z-[210] flex items-center justify-center p-4"
      }
      // Docked it is a panel inside the page, not a dialog over it — an
      // aria-modal region that traps nothing would lie to screen readers.
      role={inline ? undefined : "dialog"}
      aria-modal={inline ? undefined : true}
      aria-label={inline ? undefined : "Badges and subscriptions"}
    >
      {/* Backdrop — dim + blur so the tier cards get full attention.
          Ignored while a USDC transfer is confirming (see the Esc guard). */}
      {!inline && (
        <button
          type="button"
          aria-label="Close badges"
          onClick={() => {
            if (usdcStatus === "sending") return;
            onClose();
          }}
          className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
        />
      )}

      {/* Card frame — house ink-800 surface with the signature faint
          green ring, same shadow family as MaxAIModal's frame.
          max-h + overflow-y-auto: body scroll is locked while open, so
          the frame itself must scroll whenever it outgrows the viewport
          — otherwise the header/CTAs clip off-screen with no way to
          reach them. rounded-3xl still clips scrolled content. */}
      <div
        className={
          inline
            ? // DockTakeoverFrame already draws the border, radius, fill and
              // shadow, and owns the column's height — a second frame inside
              // it would read as a card in a card.
              "relative h-full w-full overflow-y-auto overflow-x-hidden"
            : "relative w-full max-w-[680px] max-h-[calc(100dvh-2rem)] rounded-3xl border border-ink-600 bg-ink-800 overflow-y-auto overflow-x-hidden"
        }
        style={
          inline
            ? undefined
            : {
                boxShadow:
                  "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.22), 0 0 60px rgba(74, 222, 128, 0.08)",
              }
        }
      >
        {/* ── Header ─────────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-ink-700/60">
          <div>
            <h2 className="text-[18px] font-extrabold text-white tracking-tight">
              Badges &amp; Subscriptions
            </h2>
            <p className="mt-0.5 text-[13px] text-ink-300">
              Three tiers, in order — what each one costs, and exactly what it
              unlocks.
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

        {/* ── Billing period + the ONE shared referral field ────────
            Monthly is the ONLY purchasable cadence: there is no yearly
            price anywhere, and src/lib/stripe.ts hard-rejects any price
            whose recurring interval isn't 1 month (a "working" yearly
            toggle would 503 at checkout). So the yearly half renders
            visibly, honestly dead — disabled + aria-disabled with a
            "Soon" chip and a standing explainer — never a control that
            silently does nothing.

            The referral input sits in the SAME 200px column the tier
            CTAs use, so the modal reads as one right-hand action rail
            from the top of the frame to the bottom. */}
        <div className="px-6 pt-4">
          {/* flex-wrap, not a breakpoint: the referral rail stays beside
              the pill whenever both fit (every desktop / tablet width —
              identical to before) and only drops under it when the row
              itself is too narrow to hold 240 + 16 + 200. */}
          <div className="rounded-2xl border border-white/10 bg-ink-900/60 p-4 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-[1_1_240px]">
              <BillingPeriodPill />
              <p className="mt-2 text-[10px] leading-snug text-ink-500">
                Yearly coming soon — every tier bills monthly for now. A
                referral entered here applies to whichever tier you buy.
              </p>
            </div>

            <div className="w-[200px] max-w-full shrink-0">
              <span className="block text-[10px] font-bold uppercase tracking-wide text-ink-500 mb-1">
                Referral (optional)
              </span>
              <ReferralField prefill={prefillReferrer} onValue={setReferral} />
            </div>
          </div>
        </div>

        {/* ── The three tiers, TOP TO BOTTOM in the founder's order ──
            1 · $18 Matrix   2 · $99 Organization gold check   3 · $9 Delta
            Every row is the same TierRow skeleton, so the name / price /
            benefit bands and the CTA rail cannot drift between tiers. */}
        <div className="px-6 pt-3 pb-4 space-y-3">
          {/* ── 1 · $18 Matrix ──────────────────────────────────── */}
          <TierRow
            inlineLayout={inline}
            glyph={
              <span
                className="text-green-400"
                style={{
                  filter: "drop-shadow(0 0 6px rgba(74, 222, 128, 0.55))",
                }}
              >
                <HollowCheckSeal size={18} strokeWidth={2} />
              </span>
            }
            name="Matrix"
            price={`$${MATRIX_USD}`}
            cadence="USD/month"
            benefit="Paid content subscriptions, the unified referral system — covering both subscriptions and volume — and the matrix-green check beside your name."
            tone={matrixStatus === "active" ? "active" : "default"}
            chip={
              matrixStatus === "active"
                ? {
                    label: graceRenewable ? "Grace period" : "Your plan",
                    tone: graceRenewable ? "amber" : "green",
                  }
                : undefined
            }
            error={matrixError ?? usdcError}
            // Every line here is one the SERVER enforces — see the
            // "REMOVED CLAIM" note in the file header for why the Max AI
            // co-pilot line is gone and what would bring it back.
            entitlements={[
              { label: "Run paid content subscriptions" },
              { label: "Matrix check beside your name" },
              { label: "Unified referral system — subscriptions + volume" },
              { label: "Vault scans at 1,000 diamonds (from 2,000)" },
            ]}
            rail={
              matrixStatus === "active" ? (
                // Already held — never re-offer the purchase. In the
                // GRACE window the badge is still live (perk rule) but
                // the USDC rail stays open as a renew catch-up.
                <>
                  <span className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-green-400/60 bg-green-400/10 text-green-300 text-[13px] font-extrabold">
                    <Check size={14} strokeWidth={3} />
                    {graceRenewable ? "Active — grace" : "Active"}
                  </span>
                  {graceRenewable && (
                    <>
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
                            Renew with USDC
                          </>
                        )}
                      </button>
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
                      {usdcHint && usdcStatus === "idle" && (
                        <p className="text-[10px] leading-snug text-ink-500">
                          {usdcHint}
                        </p>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={startMatrixCheckout}
                    disabled={
                      matrixStatus === "loading" || usdcStatus === "sending"
                    }
                    className={cn(
                      BTN_PRIMARY,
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
                        Pay with USDC
                      </>
                    )}
                  </button>
                  {usdcHint && usdcStatus === "idle" && (
                    <p className="text-[10px] leading-snug text-yellow-300/80">
                      {usdcHint}
                    </p>
                  )}
                </>
              )
            }
          />

          {/* ── 2 · $99 Organization gold check ─────────────────────
              The emphasised tier — it is also the gate the $9 Delta row
              below depends on, so it carries the amber ring and the
              pulse target for Delta's "See the $99 gold check" action. */}
          <TierRow
            inlineLayout={inline}
            cardRef={goldCardRef}
            pulse={goldPulse}
            glyph={
              <span className="leading-none">
                <VerifiedCheck size={18} title="Organization gold check" />
              </span>
            }
            name="Organization gold check"
            price={`$${ORG_BASE_USD}`}
            cadence="USD/month"
            benefit="Team Delta badges — the gold check your organization needs before it can put a Δ on its team."
            tone={goldActive ? "active" : "emphasis"}
            chip={
              goldActive
                ? { label: "Your organization", tone: "green" }
                : goldPastDue
                  ? { label: "Past due", tone: "amber" }
                  : { label: "For organizations", tone: "amber" }
            }
            entitlements={[
              { label: `Team Delta badges — $${ORG_SEAT_USD} per member` },
              { label: "Gold check on the org and its owner" },
              { label: "Vault scans at 500 diamonds — the lowest" },
              { label: "2× Diamond rewards", diamond: true },
            ]}
            rail={
              goldOrg ? (
                // Already held — the CTA manages, it never re-sells.
                <>
                  <span
                    className={cn(
                      "w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl text-[13px] font-extrabold",
                      goldActive
                        ? "border border-green-400/60 bg-green-400/10 text-green-300"
                        : "border border-amber-400/60 bg-amber-400/10 text-amber-300"
                    )}
                  >
                    {goldActive ? (
                      <>
                        <Check size={14} strokeWidth={3} />
                        Active
                      </>
                    ) : (
                      "Past due"
                    )}
                  </span>
                  <Link
                    href={`/orgs/${goldOrg.slug}/dashboard`}
                    onClick={onClose}
                    className={BTN_SECONDARY}
                  >
                    {goldActive ? "Manage organization" : "Fix billing"}
                  </Link>
                </>
              ) : (
                <Link
                  href="/orgs/new"
                  onClick={() => {
                    // The referral can't ride the Link's navigation, so
                    // it's handed off via sessionStorage and consumed
                    // (then cleared) by the org dashboard's activation
                    // card prefill.
                    const v = referral.trim();
                    if (v) {
                      try {
                        sessionStorage.setItem("sigma:org-referral", v);
                      } catch {
                        /* storage blocked — the dashboard field stays editable */
                      }
                    }
                    onClose();
                  }}
                  className={BTN_WHITE}
                >
                  Create your org
                </Link>
              )
            }
          />

          {/* ── 3 · $9 Delta ────────────────────────────────────────
              Three states, in priority order:
                1. HELD (deltaSeat) — the viewer already wears the Δ and
                   their org pays for it. Reports standing, never sells,
                   never locks.
                2. Unlocked (own an ACTIVE gold check, no seat) — the
                   tier is purchasable; the CTA manages the team.
                3. Locked — ONLY when the viewer has neither a seat nor a
                   gold check. It says why in words, right under the
                   price, plus a working control that takes them to the
                   tier they'd have to buy first. A disabled button with
                   no explanation is a dead control. */}
          <TierRow
            inlineLayout={inline}
            glyph={
              <span
                className="leading-none"
                style={{
                  filter: "drop-shadow(0 0 6px rgba(252, 211, 77, 0.45))",
                }}
              >
                <DeltaGlyph size={18} title="Delta badge" />
              </span>
            }
            name="Delta"
            price={`$${ORG_SEAT_USD}`}
            cadence="USD/member/month"
            benefit="Access to the unified referral system, and the lower 1,000-diamond Vault scan cost."
            gate={
              // A seat holder is NOT gated — they hold the tier. Only a
              // viewer with neither a seat nor a live gold check reads a
              // reason here.
              deltaSeat || goldActive
                ? undefined
                : goldPastDue
                  ? "Your organization's gold check is past due — Δ seats resume once its billing is current."
                  : `Requires the $${ORG_BASE_USD} Organization gold check. Buy that tier first, then add Δ seats from your org dashboard.`
            }
            tone={deltaSeat || goldActive ? "default" : "locked"}
            chip={
              deltaSeat
                ? { label: "Your seat", tone: "green" }
                : goldActive
                  ? { label: "Unlocked", tone: "green" }
                  : { label: "Locked", tone: "ink" }
            }
            entitlements={[
              { label: "Unified referral system — subscriptions + volume" },
              { label: "Vault scans at 1,000 diamonds (from 2,000)" },
              { label: "Δ badge on every active member" },
              { label: "2× Diamond rewards", diamond: true },
            ]}
            rail={
              deltaSeat ? (
                // HELD — mirrors the Matrix "Active" branch above: the
                // state first, then a real destination. Never re-offers
                // the purchase, never points at the $99 tier.
                <>
                  <span className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-green-400/60 bg-green-400/10 text-green-300 text-[13px] font-extrabold">
                    <Check size={14} strokeWidth={3} />
                    Active
                  </span>
                  <Link
                    href={
                      deltaSeatOwned
                        ? `/orgs/${deltaSeat.slug}/dashboard`
                        : `/orgs/${deltaSeat.slug}`
                    }
                    onClick={onClose}
                    className={BTN_SECONDARY}
                  >
                    {deltaSeatOwned ? "Manage your team" : "View your team"}
                  </Link>
                  <p className="text-[10px] leading-snug text-ink-500">
                    via {deltaSeat.name} — the org covers your seat.
                  </p>
                </>
              ) : goldActive ? (
                <Link
                  href={`/orgs/${goldOrg!.slug}/dashboard`}
                  onClick={onClose}
                  className={cn(
                    BTN_SECONDARY,
                    "bg-white/[0.12] hover:bg-white/[0.18] border-ink-600 text-[13px] font-extrabold"
                  )}
                >
                  Manage your team
                </Link>
              ) : (
                <>
                  {/* NOT a button — a locked state marker. Nothing here
                      pretends to be pressable. */}
                  <div
                    aria-disabled="true"
                    className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-600 bg-white/[0.02] text-ink-400 text-[12px] font-bold select-none"
                  >
                    <Lock size={12} strokeWidth={2.5} />
                    Gold check required
                  </div>
                  {goldPastDue ? (
                    <Link
                      href={`/orgs/${goldOrg!.slug}/dashboard`}
                      onClick={onClose}
                      className={BTN_SECONDARY}
                    >
                      Fix org billing
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={revealGoldTier}
                      className={BTN_SECONDARY}
                    >
                      {`See the $${ORG_BASE_USD} gold check ↑`}
                    </button>
                  )}
                </>
              )
            }
          />
        </div>

        {/* ── Footer — payment line + the org management path ─────── */}
        <div className="px-6 pb-5 flex flex-col items-center gap-1.5">
          <p className="text-[11px] text-ink-400 text-center">{PAY_LINE}</p>
          <p className="text-[10px] text-ink-500 text-center">
            The gold check and Δ seats check out in the org flow — card or
            USDC.
          </p>
          <Link
            href="/orgs"
            onClick={onClose}
            className="mt-0.5 text-[12px] font-semibold text-ink-400 hover:text-green-300 transition-colors"
          >
            Manage your organizations →
          </Link>
        </div>
      </div>
    </div>
  );

  // Inline renders IN PLACE. Portalling to <body> is exactly what stopped
  // this component being dockable: the storefront escaped the dock column
  // and left it empty (the Dex Boost bug).
  return inline ? modal : createPortal(modal, document.body);
}

/* ── TierRow ───────────────────────────────────────────────────────
 * ONE tier, and the only place a tier's geometry is defined. Two
 * columns: a spec column (name / price / benefit) and a fixed 200px CTA
 * rail. Because all three tiers render through here at the same card
 * width, every primary CTA inherits one left edge, one width (200px)
 * and one height (40px), and the name / price / benefit bands land on
 * identical offsets. The fixed band heights below ARE the founder's
 * "repeating baseline" — see the file header for the offset table.
 *
 *   name band     h-6            → offset  0
 *   price band    mt-2 h-9       → offset 32
 *   benefit band  mt-2 min-h-13  → offset 76
 *   CTA rail      sm:pt-[30px]   → first control at offset 30
 *
 * `gate` is not optional decoration: a tier rendered `locked` MUST pass
 * one, because the locked slot in the rail is deliberately inert and the
 * reason has to be readable somewhere. */
function TierRow({
  glyph,
  name,
  price,
  cadence,
  benefit,
  gate,
  chip,
  tone = "default",
  rail,
  entitlements,
  error,
  cardRef,
  pulse = false,
  inlineLayout = false,
}: {
  /** True when this row renders inside the 520px dock column. Tailwind's
   *  `sm:` is a VIEWPORT query, so without this the content/rail split and
   *  the entitlement list would still go 2-up inside a narrow column at a
   *  wide viewport — the classic dock-in-a-wide-window trap. */
  inlineLayout?: boolean;
  glyph: React.ReactNode;
  name: string;
  /** Whole-dollar price string, e.g. "$18" — never derived or rounded here. */
  price: string;
  /** Billing cadence rendered beside the price, e.g. "USD/month". */
  cadence: string;
  /** What the tier grants, in the founder's words. */
  benefit: string;
  /** The legible reason a locked tier is locked. Required when tone is
   *  "locked" — an unexplained disabled control is a dead control. */
  gate?: string;
  chip?: { label: string; tone: "green" | "amber" | "ink" };
  /** default = plain surface · emphasis = the amber org tier ·
   *  active = the viewer holds it · locked = unavailable to this viewer. */
  tone?: "default" | "emphasis" | "active" | "locked";
  /** CTA column. First child MUST be a 40px-tall control so the rail's
   *  30px top offset lands every tier's primary CTA on one line. */
  rail: React.ReactNode;
  entitlements: { label: string; diamond?: boolean }[];
  error?: string | null;
  cardRef?: React.RefObject<HTMLDivElement | null>;
  /** Brief amber ring — Delta's "See the $99 gold check" target flash. */
  pulse?: boolean;
}) {
  return (
    <div
      ref={cardRef}
      className={cn(
        "relative rounded-2xl border p-4 transition-shadow duration-300",
        tone === "active"
          ? "border-green-400/60 bg-ink-900/60 shadow-[0_0_20px_-6px_rgba(74,222,128,0.45)]"
          : tone === "emphasis"
            ? "border-amber-400/35 bg-ink-800 shadow-[0_0_28px_-10px_rgba(251,191,36,0.35)]"
            : tone === "locked"
              ? "border-ink-700 bg-ink-950/40"
              : "border-white/10 bg-ink-900/60",
        pulse && "ring-2 ring-amber-300/70"
      )}
    >
      <div
        className={
          inlineLayout
            ? "grid grid-cols-1 gap-4"
            : "grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_200px] gap-4"
        }
      >
        {/* ── Spec column — the repeating baseline lives here ─────── */}
        <div className="min-w-0 sm:min-h-[148px]">
          {/* Name band — 24px */}
          <div className="h-6 flex items-center gap-2">
            <span
              className={cn(
                "leading-none inline-flex",
                tone === "locked" && "opacity-45 saturate-50"
              )}
            >
              {glyph}
            </span>
            <span
              className={cn(
                "text-[13px] font-semibold tracking-tight truncate",
                tone === "locked" ? "text-ink-300" : "text-white"
              )}
            >
              {name}
            </span>
            {chip && (
              <span
                className={cn(
                  "shrink-0 text-[9px] uppercase font-bold tracking-wide px-1.5 py-0.5 rounded-full border leading-none",
                  chip.tone === "green"
                    ? "border-green-400/60 text-green-300"
                    : chip.tone === "amber"
                      ? "border-amber-400/60 text-amber-300"
                      : "border-ink-600 text-ink-400"
                )}
              >
                {chip.label}
              </span>
            )}
          </div>

          {/* Price band — 36px, offset 32 */}
          <div className="mt-2 h-9 flex items-baseline gap-1.5">
            <span
              className={cn(
                "text-[30px] leading-none font-extrabold tracking-tight tabular-nums",
                tone === "locked" ? "text-ink-400" : "text-white"
              )}
            >
              {price}
            </span>
            <span className="text-[10px] font-semibold text-ink-500">
              {cadence}
            </span>
          </div>

          {/* Benefit band — offset 76 */}
          <div className="mt-2 min-h-[52px]">
            <p className="text-[12px] leading-snug text-ink-200">{benefit}</p>
            {gate && (
              <p className="mt-1 text-[11px] leading-snug text-amber-300/90">
                {gate}
              </p>
            )}
          </div>
        </div>

        {/* ── CTA rail — 200px, first control at offset 30 ────────── */}
        <div className="sm:pt-[30px] flex flex-col gap-2">{rail}</div>
      </div>

      {error && (
        <p className="mt-3 text-[11px] leading-snug text-red-400" role="alert">
          {error}
        </p>
      )}

      {/* Entitlements — single-line rows, two columns, identical count
          per tier so the cards keep a matching lower block. */}
      <ul
        className={
          inlineLayout
            ? "mt-4 pt-3 border-t border-white/10 grid grid-cols-1 gap-x-4 gap-y-1.5"
            : "mt-4 pt-3 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5"
        }
      >
        {entitlements.map((e) => (
          <li key={e.label} className="flex items-center gap-2">
            <span
              className={cn(
                "h-4 w-4 shrink-0 rounded-full border inline-flex items-center justify-center",
                e.diamond
                  ? "border-green-400/50 text-green-300"
                  : "border-ink-600 text-ink-300"
              )}
            >
              {e.diamond ? (
                <DiamondGlyph size={9} glow={false} />
              ) : (
                <Check size={9} strokeWidth={3} />
              )}
            </span>
            <span
              className={cn(
                "min-w-0 text-[11px] leading-snug",
                e.diamond ? "text-green-300 font-semibold" : "text-ink-200"
              )}
            >
              {e.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── BillingPeriodPill ─────────────────────────────────────────────
 * The Monthly / "Save with yearly billing · Soon" segmented pill. It is
 * 270px wide at design size, which is wider than the row's left column
 * on a phone, so it scales as ONE block: k = its measured column width
 * / 270, and every dimension (height, padding, gaps, type) is design*k.
 * k is floored at 9/11 so the 11px labels never drop under 9px; the
 * 9px "Soon" chip text already sits on that floor and holds, so k is
 * taken against 280 (270 + the ~10px that held chip text needs back
 * once everything around it shrinks) — at full size k is 1 regardless,
 * since the desktop column is 380 wide. Below the
 * floor (≈ a 320px phone) the yearly label may wrap to a second line
 * inside the same pill rather than spilling out of it. */
const BILLING_PILL_DESIGN_W = 280;

function BillingPeriodPill() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => setWidth(el.getBoundingClientRect().width);
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 0 until measured → design size, so the first paint is never mis-scaled.
  const k =
    width > 0
      ? Math.min(1, Math.max(9 / 11, width / BILLING_PILL_DESIGN_W))
      : 1;
  const px = (n: number) => `${n * k}px`;

  return (
    <div ref={ref} className="w-full min-w-0">
      <div
        role="group"
        aria-label="Billing period"
        className="max-w-full inline-flex items-center rounded-full border border-white/10 bg-ink-950/70"
        style={{ gap: px(4), padding: px(4) }}
      >
        <span
          aria-current="true"
          className="shrink-0 inline-flex items-center rounded-full bg-white/10 text-white font-bold tracking-tight"
          style={{ height: px(28), paddingInline: px(12), fontSize: px(11) }}
        >
          Monthly
        </span>
        <button
          type="button"
          disabled
          aria-disabled="true"
          title="Yearly billing isn't available yet"
          className="min-w-0 inline-flex items-center rounded-full bg-transparent text-ink-500 font-bold tracking-tight text-left opacity-60 cursor-not-allowed"
          style={{
            minHeight: px(28),
            paddingLeft: px(12),
            paddingRight: px(6),
            gap: px(6),
            fontSize: px(11),
          }}
        >
          <span className="min-w-0">Save with yearly billing</span>
          <span
            className="shrink-0 rounded-full border border-ink-600 text-[9px] uppercase tracking-wide leading-none text-ink-500"
            style={{ paddingInline: px(6), paddingBlock: px(2) }}
          >
            Soon
          </span>
        </button>
      </div>
    </div>
  );
}

/* ── ReferralField ─────────────────────────────────────────────────
 * The ONE purchase-time referral entry (code or @handle): owns its own
 * value + debounced /api/referrals/validate check, seeds once from the
 * signup-referrer prefill, and reports the raw value upward via onValue
 * for whichever tier the viewer buys (the Matrix checkout/verify bodies,
 * or the Gold sessionStorage handoff).
 *
 * h-10 deliberately — it sits at the top of the same 200px right-hand
 * column every tier CTA occupies, so the whole rail is one 200×40 stack. */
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
        placeholder="Code or @handle"
        aria-label="Referral code or @handle (optional)"
        spellCheck={false}
        autoComplete="off"
        className={cn(
          "w-full h-10 rounded-xl border bg-ink-950/60 px-3 text-[12px] text-white placeholder:text-ink-600 outline-none transition",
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
