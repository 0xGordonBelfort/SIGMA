// Sigma Wallet section — the hero block on /settings.
//
// Renders:
//   • Section title + short description
//   • Two side-by-side balance cards (SOL on the left, USDC on the
//     right) with a chain glyph and a large bold amount
//   • Two action buttons underneath: Fund Wallet + View Wallet Address
//
// Why this is its own component (not just inlined in page.tsx):
//   • Balances come from `useSigmaWallet()` which is client-side
//     (Privy SDK + Solana RPC). Page.tsx is a Server Component, so
//     this needs to be a `"use client"` boundary.
//   • The address modal owns its own open/close state.
//
// Empty / not-yet-provisioned states are handled gracefully — if the
// user has no embedded wallet (legacy account from before the Privy
// migration), we show a friendly nudge to set one up rather than
// crashing. Same applies when the Privy SDK isn't yet installed
// (graceful degrade) — balances render as "—" until the hook returns.

"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  Copy,
  Wallet,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { tryFundWallet, useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { FundWalletModal } from "@/components/wallet/FundWalletModal";
import { ChangeWalletModal } from "@/components/wallet/ChangeWalletModal";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  useLedgerBalance,
  microUsdToDisplay,
} from "@/lib/ledger/useLedgerBalance";

/**
 * Per-asset background treatment for the SOL and USDC tiles.
 *
 * Using dark Tailwind gradients for now (no PNG dependency). When
 * we're ready to swap in the matrix-art PNGs the user designed,
 * save them at:
 *   public/wallet/sol-bg.png   ← purple Solana art
 *   public/wallet/usdc-bg.png  ← green USDC art
 * …and replace each gradient string below with an inline-style
 * `backgroundImage: url("/wallet/sol-bg.png"), backgroundSize:
 * contain, backgroundPosition: center, opacity: 0.6` block on the
 * absolute background layer inside <BalanceTile />.
 *
 * Tailwind gradient stops:
 *   • SOL  → violet-900 / violet-950 / black, diagonal
 *   • USDC → emerald-900 / emerald-950 / black, diagonal
 * Both stay deep enough to read as dark on the rest of the page
 * while still tinting clearly toward the asset's brand color.
 */
const SOL_GRADIENT =
  "bg-gradient-to-br from-violet-900 via-violet-950 to-black";
const USDC_GRADIENT =
  "bg-gradient-to-br from-emerald-900 via-emerald-950 to-black";

/**
 * Build a stable Solana-looking base58 address from a user id.
 *
 * Demo-switch-only: feeds the "View Wallet Address" modal preview when
 * neither Privy nor Prisma has surfaced a real address. It is never
 * presented as a funding target (the Fund Wallet modal only ever
 * receives a real address). The output:
 *   • is deterministic per user id (same input → same output)
 *   • uses Solana's base58 alphabet (no 0/O/I/l) so it reads as
 *     a real address at a glance
 *   • is 44 chars long, matching real Solana addresses
 *   • is clearly synthetic — anyone trying to use it on-chain
 *     will get nothing back. The modal labels it accordingly.
 *
 * The hash is a tiny xorshift over the input bytes; we don't need
 * cryptographic strength because the output is purely cosmetic.
 */
function deriveDemoAddress(userId: string): string {
  const ALPHABET =
    "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  // Mix all input bytes into a single 32-bit seed.
  let seed = 0x811c9dc5;
  for (let i = 0; i < userId.length; i++) {
    seed ^= userId.charCodeAt(i);
    seed = Math.imul(seed, 0x01000193) >>> 0;
  }
  // Stream out 44 base58-alphabet characters. Each step advances
  // the seed via a small linear-congruential step so successive
  // characters don't repeat.
  let out = "";
  for (let i = 0; i < 44; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out += ALPHABET[seed % ALPHABET.length];
  }
  return out;
}

export function SigmaWalletSection({
  /** Persisted wallet address from the user's Prisma row. Privy-
   *  managed `embeddedWalletAddress` preferred, legacy `walletAddress`
   *  as a backstop. Either may be null on accounts that haven't
   *  finished provisioning yet. */
  fallbackAddress,
  /** User id from the Prisma row — used as a deterministic seed for
   *  the demo-switch-only address preview in the View Wallet Address
   *  modal. Ignored outside demo mode. */
  userId,
}: {
  fallbackAddress?: string | null;
  userId?: string;
} = {}) {
  // USD-first: balance tiles denominate in dollars at the live rate.
  const { price: swSolUsd } = useSolUsd();
  const demo = useDemoMode();
  const wallet = useSigmaWallet();
  // ── THE USDC FIGURE IS A LEDGER BALANCE ──
  // `wallet.usdcBalance` is an on-chain read through solanaConfig.ts, which is
  // network-aware and DEFAULTS TO DEVNET while the USD ledger is MAINNET, so it
  // rendered 0 for a user holding real money. It is also the wrong question:
  // the balance is backed by stablecoins across four chains, not by one
  // wallet's token account, so a Base deposit belongs in this figure too.
  //
  // null while loading, NOT 0 — these tiles render "—" for null, and a
  // confident zero over an unread balance is how a user concludes their money
  // is gone. SOL beside it stays a wallet read: SOL is not a ledger asset.
  const ledger = useLedgerBalance();
  const ledgerUsd = ledger.balance
    ? microUsdToDisplay(ledger.balance.available)
    : null;

  const [addressOpen, setAddressOpen] = useState(false);
  // Fund Wallet opens its own branded modal — distinct from the
  // plain "View Wallet Address" modal so users get a premium,
  // explicitly-Sigma funding flow with both Apple Pay/Card (when
  // Privy is wired) and a direct send-to-address fallback.
  const [fundOpen, setFundOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);

  // ── Address resolution ─────────────────────────────────────
  // Privy live → Prisma persisted. The synthetic demo address only
  // exists under the viewer's demo switch and only feeds the View Wallet Address
  // modal's clearly-labelled preview — it is NEVER passed to the
  // Fund Wallet modal, so a fake address can't be presented as a
  // funding target in any mode.
  const realAddress = wallet.address ?? fallbackAddress ?? null;
  const demoAddress =
    demo && !realAddress && userId ? deriveDemoAddress(userId) : null;
  const isDemoAddress = demoAddress !== null;

  // Helpers for the balance tile copy. Whole numbers render without
  // trailing zeros ("0", "12", "1234"); fractional render with trimmed
  // trailing zeros ("0.5", "12.345"). null = still loading from RPC.
  function fmtBalance(value: number | null, precision: number): string {
    if (value == null) return "—";
    return value.toFixed(precision).replace(/\.?0+$/, "") || "0";
  }

  // One scale factor for the balance tiles + action row (the app-wide
  // "same design, smaller" rule): measured against the composition's own
  // natural width, never a breakpoint. k = 1 on desktop, so nothing changes
  // there; on a phone the whole block shrinks together instead of clipping
  // the balance and wrapping the label and button copy.
  const fit = useWalletBlockScale();
  const k = fit.k;
  const px = (design: number) => design * k;
  const btnStyle = {
    height: px(40),
    paddingInline: px(20),
    gap: px(8),
    fontSize: textPx(14, k),
  };

  return (
    <section aria-labelledby="sigma-wallet-heading" className="space-y-3">
      {/* Heading + supporting copy. The Sigma mark sits inline with
          the heading text — same baseline, scaled to roughly the
          cap-height of the wordmark so the lockup reads as one
          unit. The description sits below as before. */}
      <div>
        <h2
          id="sigma-wallet-heading"
          className="text-lg font-extrabold tracking-tight text-white inline-flex items-center gap-2"
        >
          {/* SigmaMark scaled to ~22px so its rounded square reads at
              the same visual weight as the `text-lg` (18px) wordmark
              "Sigma Wallet" next to it — the mark's internal padding
              makes 22px feel right for a `text-lg` neighbour. */}
          <SigmaMark size={22} />
          <span>Sigma Wallet</span>
        </h2>
        <p className="text-[13px] text-ink-400 leading-relaxed mt-0.5">
          Your built-in wallet for earnings and payments. Created automatically.
        </p>
      </div>

      {/* Two balance tiles side-by-side. `grid-cols-2` keeps them
          equal width on every screen — they don't stack on mobile,
          which keeps the SOL/USDC parity glanceable. Each tile is
          painted with a dark diagonal gradient toward the asset's
          brand color (purple for SOL, green for USDC). On top:
          small "SOL" / "USDC" label in the top-left, large bold
          balance in the dead center.
          During the provisioning grace window, the tile body shows
          a shimmering skeleton bar in place of the balance so the
          user sees the wallet is actively loading rather than a
          confusing dash placeholder. */}
      <div ref={fit.ref}>
      <div className="grid grid-cols-2" style={{ gap: px(12) }}>
        <BalanceTile
          k={k}
          label="SOL"
          gradientClass={SOL_GRADIENT}
          value={
            wallet.solBalance != null && swSolUsd != null
              ? `$${fmtBalance(wallet.solBalance * swSolUsd, 2)}`
              : "—"
          }
          accent="violet"
        />
        <BalanceTile
          k={k}
          label="USD Balance"
          gradientClass={USDC_GRADIENT}
          value={
            // Ledger (multichain USD) figure, dollar-prefixed. null =
            // still loading → "—", never a confident $0.
            ledgerUsd != null ? `$${fmtBalance(ledgerUsd, 2)}` : "—"
          }
          accent="emerald"
        />
      </div>

      {/* Action row — Fund Wallet (primary, white fill) + View Wallet
          Address (secondary, outlined). Both buttons are ALWAYS
          clickable and open distinct modals:
            • Fund Wallet → opens the branded FundWalletModal with
              Apple Pay/Card (via Privy on-ramp when available) and
              a direct send-to-address option. This is the primary,
              "premium" funding surface — feels like Sigma's own
              flow, not a generic address sheet.
            • View Wallet Address → opens the plain AddressModal
              that just shows the resolved address with a copy chip
              and the Solana-only warning footer.
          We deliberately do NOT gate these on a `hasWallet` check —
          previous versions had a `disabled={!hasWallet}` guard that
          left the buttons frozen for accounts where Privy hasn't
          returned and the Prisma fallback is also null. The modals
          themselves handle every address state internally. */}
      <div
        className="grid grid-cols-2"
        style={{ gap: px(12), marginTop: px(12), paddingTop: px(4) }}
      >
        <Button
          onClick={() => setFundOpen(true)}
          className="w-full inline-flex items-center justify-center"
          style={btnStyle}
        >
          <ArrowDownToLine size={px(14)} className="shrink-0" />
          <span data-fit="btn" className="whitespace-nowrap">
            Fund Wallet
          </span>
        </Button>
        <Button
          variant="secondary"
          onClick={() => setAddressOpen(true)}
          className="w-full inline-flex items-center justify-center"
          style={btnStyle}
        >
          <Wallet size={px(14)} className="shrink-0" />
          <span data-fit="btn" className="whitespace-nowrap">
            View Wallet Address
          </span>
        </Button>
      </div>
      </div>

      {/* Re-pairing. An account and a wallet are 1:1 and the pairing used to
          be write-once in practice: signup set it and no surface could ever
          change it, stranding anyone who lost access to a wallet or wanted
          payouts elsewhere. Kept visually quieter than Fund / View because
          it is the rare, deliberate action — and it is a payout destination,
          so the modal makes the user read the new address back before it
          writes. Not gated on an existing address: an account that somehow
          has none still needs a way to pair one. */}
      <button
        type="button"
        onClick={() => setChangeOpen(true)}
        className="mt-2 w-full rounded-lg border border-ink-700 px-3 py-2 text-[12px] font-semibold text-ink-300 transition hover:border-ink-600 hover:text-white"
      >
        Change wallet address
      </button>

      {changeOpen && (
        <ChangeWalletModal
          currentAddress={realAddress}
          onClose={() => setChangeOpen(false)}
        />
      )}

      {addressOpen && (
        <AddressModal
          address={realAddress ?? demoAddress}
          isDemo={isDemoAddress}
          onClose={() => setAddressOpen(false)}
        />
      )}

      {fundOpen && (
        <FundWalletModal
          address={realAddress}
          canApplePay={wallet.ready && !!wallet.address}
          onApplePay={async () => {
            // Toasts on refusal (the card on-ramp is off in Privy today);
            // this sheet IS the fallback, so it stays open on the address.
            await tryFundWallet(wallet);
          }}
          onClose={() => setFundOpen(false)}
        />
      )}
    </section>
  );
}

/* ─── Balance tile ───────────────────────────────────────────────── */

function BalanceTile({
  k,
  label,
  gradientClass,
  value,
  accent,
}: {
  /** The block's scale factor (see useWalletBlockScale). */
  k: number;
  /** Top-left asset label, e.g. "SOL" or "USDC". */
  label: string;
  /** Tailwind gradient classes painted directly onto the tile
   *  background. Either `SOL_GRADIENT` or `USDC_GRADIENT`. */
  gradientClass: string;
  /** The user's balance, already formatted. */
  value: string;
  /** Accent palette — violet for SOL, emerald for USDC. Drives the
   *  ring color around the tile. */
  accent: "violet" | "emerald";
}) {
  const ring =
    accent === "violet"
      ? "ring-violet-500/30"
      : "ring-emerald-500/30";

  return (
    <div
      className={
        "relative border border-ink-700 ring-1 overflow-hidden " +
        gradientClass +
        " " +
        ring
      }
      style={{ borderRadius: 10 * k, minHeight: 180 * k }}
    >
      {/* Top-left label — clean white per spec. */}
      <span
        data-fit="label"
        className="relative inline-block whitespace-nowrap font-extrabold tracking-widest text-white uppercase"
        style={{
          paddingInline: 16 * k,
          paddingTop: 12 * k,
          fontSize: textPx(14, k),
          lineHeight: 20 / 14,
        }}
      >
        {label}
      </span>

      {/* Centered balance. `tabular-nums` keeps the digits in
          monospace columns so a $1,234.56 balance doesn't shift
          as it ticks. The drop-shadow gives the number weight
          on top of the gradient. */}
      <div
        className="relative flex items-center justify-center"
        style={{
          paddingInline: 16 * k,
          paddingBottom: 16 * k,
          paddingTop: 8 * k,
          minHeight: 140 * k,
        }}
      >
        <span
          data-fit="value"
          className="whitespace-nowrap font-extrabold text-white tabular-nums leading-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]"
          style={{ fontSize: 36 * k }}
        >
          {value}
        </span>
      </div>
    </div>
  );
}

/* ─── Block scale ────────────────────────────────────────────────── */

/** Small UI text follows k but never drops under 9px (the legibility floor
 *  the rest of the mobile pass holds to). The floor only engages at the very
 *  narrowest widths, where the scaled padding absorbs the difference. */
function textPx(design: number, k: number): number {
  return Math.max(9, design * k);
}

/** Design-scale chrome around each measured run of text: tile = 1px borders
 *  + px-4 each side; button = 1px borders + px-5 each side + 14px icon + 8px
 *  gap. Column gap between the two cells = 12px. */
const TILE_CHROME = 2 + 32;
const BTN_CHROME = 2 + 40 + 14 + 8;
const COL_GAP = 12;

/** k for the wallet tiles + action row: the largest scale in [0.5, 1] at
 *  which every value, label and button label fits its half-width cell on one
 *  line. Natural (k = 1) text widths are recovered from the rendered widths
 *  by dividing out each run's current font scale, so there is no feedback
 *  loop. Two equal columns of width (W - 12k) / 2 hold a need N when
 *  k <= W / (2N + 12). */
function useWalletBlockScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const natural = (sel: string, designFs: number) => {
      let max = 0;
      el.querySelectorAll<HTMLElement>(sel).forEach((n) => {
        const cs = getComputedStyle(n);
        const fs = parseFloat(cs.fontSize) || designFs;
        const pad =
          (parseFloat(cs.paddingLeft) || 0) +
          (parseFloat(cs.paddingRight) || 0);
        const w = (n.getBoundingClientRect().width - pad) * (designFs / fs);
        if (w > max) max = w;
      });
      return max;
    };
    const measure = () => {
      const W = el.getBoundingClientRect().width;
      if (!W) return;
      const need = Math.max(
        natural('[data-fit="value"]', 36) + TILE_CHROME,
        natural('[data-fit="label"]', 14) + TILE_CHROME,
        natural('[data-fit="btn"]', 14) + BTN_CHROME,
      );
      const next = Math.min(1, Math.max(0.5, W / (2 * need + COL_GAP)));
      setK((prev) => (Math.abs(prev - next) > 0.01 ? next : prev));
    };
    measure();
    // The block box (viewport changes) and each balance (it ticks in from
    // "—" once the RPC / ledger answers) both re-derive k.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll('[data-fit="value"]').forEach((n) => ro.observe(n));
    return () => ro.disconnect();
  }, []);
  return { ref, k };
}

/* ─── Address modal ──────────────────────────────────────────────── */

function AddressModal({
  address,
  isDemo,
  onClose,
}: {
  /** The address to display. Null when no real address exists (and
   *  we're not in demo mode) — renders a "not ready yet" state with
   *  no address and no copy control. */
  address: string | null;
  /** True when `address` is the demo-switch-only synthetic preview
   *  rather than a real Privy/Prisma address. Surfaces an explicit
   *  "do not send funds" warning so the value can't be mistaken for
   *  a funding target. */
  isDemo?: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  // Escape closes, like every other sheet in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function copy() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — silently no-op */
    }
  }

  return (
    // z-[200]: below the z-[100] mobile BottomMobileNav this dialog was
    // painted over — and the nav stayed tappable — at 375px.
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sigma Wallet address"
      className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <h3 className="text-base font-bold inline-flex items-center gap-2">
            Sigma Wallet address
            {isDemo && (
              <span
                className="text-[10px] uppercase tracking-widest font-extrabold px-2 py-0.5 rounded-full border border-amber-400/60 bg-amber-400/10 text-amber-300"
                title="Demo address — do not send funds. Real wallet provisioning happens via Privy."
              >
                Demo
              </span>
            )}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-5 pb-5 space-y-3">
          {address ? (
            <>
              <p className="text-[12px] text-ink-400 leading-relaxed">
                {isDemo
                  ? "Demo address — do not send funds. This is a preview of how your wallet address will appear. Once Privy provisions your real embedded wallet, the address below is replaced and incoming SOL or USDC arrives there."
                  : "Send SOL or USDC to this address to fund your Sigma Wallet. All earnings and payouts arrive here too."}
              </p>
              <button
                type="button"
                onClick={copy}
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-ink-600 bg-ink-800 hover:border-white transition px-4 py-3 text-left"
                title="Copy address"
              >
                <span className="font-mono text-[13px] text-ink-100 break-all leading-relaxed">
                  {address}
                </span>
                <span className="shrink-0 inline-flex items-center justify-center h-7 w-7 rounded-md text-ink-300">
                  {copied ? (
                    <Check size={14} className="text-green-400" />
                  ) : (
                    <Copy size={14} />
                  )}
                </span>
              </button>
              <p className="text-[11px] text-ink-500 leading-relaxed">
                This is a Solana address. Only send SOL or SPL tokens
                (USDC on Solana). Sending other chains will result in
                lost funds.
              </p>
            </>
          ) : (
            <p className="text-[12px] text-ink-400 leading-relaxed">
              Your Sigma Wallet is not ready yet. Your address will
              appear here once your wallet has been provisioned.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

