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
//   • Matrix → POST /api/subscriptions/matrix/checkout
//       200 { url }                  → window.location.assign(url)
//       409 { error: ALREADY_SUBSCRIBED } → card flips to "Active ✓"
//       503 { error: STRIPE_NOT_CONFIGURED } / network → inline error
//     (There is no GET status endpoint under /api/subscriptions/** yet,
//     so the 409 is the source of truth for "already subscribed".)
//   • Gold + Team Delta → /orgs/new (the create-org flow already prices
//     the $99 base + $9 seats), with a "Manage your organizations"
//     footer link to /orgs.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Loader2, Check } from "lucide-react";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { DeltaGlyph } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn } from "@/lib/utils";

interface BadgesModalProps {
  open: boolean;
  onClose: () => void;
}

/** Matrix CTA lifecycle. "active" is sticky for the session once a 409
 *  confirms the viewer already holds the subscription — reopening the
 *  modal keeps showing "Active ✓" instead of re-offering checkout. */
type MatrixStatus = "idle" | "loading" | "active";

export function BadgesModal({ open, onClose }: BadgesModalProps) {
  const [matrixStatus, setMatrixStatus] = useState<MatrixStatus>("idle");
  const [matrixError, setMatrixError] = useState<string | null>(null);

  // Esc to close + body scroll lock — identical to MaxAIModal.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  // Clear transient state on each open: a stale error shouldn't greet
  // the user next time, and an in-flight "loading" (user navigated
  // back from Stripe via bfcache) should re-offer the button. The
  // sticky "active" state survives on purpose.
  useEffect(() => {
    if (!open) return;
    setMatrixError(null);
    setMatrixStatus((s) => (s === "loading" ? "idle" : s));
  }, [open]);

  async function startMatrixCheckout() {
    if (matrixStatus !== "idle") return;
    setMatrixError(null);
    setMatrixStatus("loading");
    try {
      const res = await fetch("/api/subscriptions/matrix/checkout", {
        method: "POST",
      });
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
      {/* Backdrop — dim + blur so the tier cards get full attention. */}
      <button
        type="button"
        aria-label="Close badges"
        onClick={onClose}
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
            className="h-9 w-9 shrink-0 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 hover:border-green-500/55 text-ink-300 hover:text-white transition"
          >
            <span className="text-[16px] leading-none font-bold">×</span>
          </button>
        </div>

        {/* ── Tier cards — side by side, stacking on narrow ───────── */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 px-6 py-5">
          {/* 1 · Matrix — personal $18/mo */}
          <TierCard
            name="Matrix"
            price="$18"
            per="/mo"
            active={matrixStatus === "active"}
            preview={
              // The REAL hollow matrix-green seal — exactly the mark
              // that renders next to the subscriber's name in feeds.
              <span
                className="text-green-400"
                style={{
                  filter: "drop-shadow(0 0 6px rgba(74, 222, 128, 0.55))",
                }}
              >
                <HollowCheckSeal size={30} strokeWidth={2} />
              </span>
            }
            blurb="Personal verified badge — the hollow matrix-green seal next to your name, everywhere on Sigma."
            cta={
              matrixStatus === "active" ? (
                // Active ✓ — the viewer already holds this tier.
                <span className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-xl border border-green-400/60 bg-green-400/10 text-green-300 text-[13px] font-extrabold">
                  <Check size={14} strokeWidth={3} />
                  Active
                </span>
              ) : (
                <button
                  type="button"
                  onClick={startMatrixCheckout}
                  disabled={matrixStatus === "loading"}
                  className={cn(
                    "w-full h-9 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 text-black text-[13px] font-extrabold transition-all duration-150 ease-out",
                    matrixStatus === "loading"
                      ? "opacity-70 cursor-wait"
                      : "hover:bg-green-400 active:scale-[0.97]"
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
              )
            }
            error={matrixError}
          />

          {/* 2 · Team Delta — $9 per member per month (org seat item) */}
          <TierCard
            name="Team Delta"
            price="$9"
            per="/member/mo"
            multiplier
            preview={
              // The REAL Δ glyph from BadgeIcon — exactly the amber
              // mark ACTIVE org members render next to their names in
              // feeds (glyph carries its own text-amber-300; the glow
              // here matches the other cards' preview treatment).
              <span
                style={{
                  filter: "drop-shadow(0 0 6px rgba(252, 211, 77, 0.45))",
                }}
              >
                <DeltaGlyph size={30} title="Team Delta badge" />
              </span>
            }
            blurb="Delta badges for every team member of your organization."
            cta={
              <Link
                href="/orgs/new"
                onClick={onClose}
                className="w-full h-9 inline-flex items-center justify-center rounded-xl border border-green-400/60 bg-green-400/10 text-green-300 text-[13px] font-extrabold hover:bg-green-400/20 hover:border-green-300 transition-all duration-150 ease-out active:scale-[0.97]"
              >
                Add your team
              </Link>
            }
          />

          {/* 3 · Gold — $99/mo organization base subscription */}
          <TierCard
            name="Gold"
            price="$99"
            per="/mo"
            tag="For organizations"
            multiplier
            preview={
              // The REAL gold check — same component feeds render for
              // owners + orgs on an ACTIVE $99 subscription.
              <VerifiedCheck size={30} title="Gold checkmark" />
            }
            blurb="Organization gold checkmark — the top-tier mark, for your org and its owner."
            cta={
              <Link
                href="/orgs/new"
                onClick={onClose}
                className="w-full h-9 inline-flex items-center justify-center rounded-xl border border-green-400/60 bg-green-400/10 text-green-300 text-[13px] font-extrabold hover:bg-green-400/20 hover:border-green-300 transition-all duration-150 ease-out active:scale-[0.97]"
              >
                Create your org
              </Link>
            }
          />
        </div>

        {/* ── Footer — secondary path to org management ───────────── */}
        <div className="px-6 pb-5 flex items-center justify-center">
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
          : "border-ink-700"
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

      {error && (
        <p className="mt-2 text-[11px] leading-snug text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
