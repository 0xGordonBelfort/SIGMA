"use client";

// Super Chat composer — opens from a button in the live space.
//
// Slider: $0–$5000 USDC, with quick-pick chips ($5/$10/$20/$50/$100).
// Pay path: USDC via Phantom (default if connected), or fall back to Stripe
// Checkout. The amount is sent to /api/streams/[id]/super-chats which returns
// either a Stripe Checkout URL (CARD path) or a destination + amountAtomic
// for the client to sign and send (USDC path). On USDC tx submit we PATCH
// /api/streams/[id]/super-chats/[scid]/confirm with the signature.
//
// Mobile-app pricing
// ------------------
// When the composer is rendered inside our wrapped iOS / Android app
// (`usePlatform()` returns "ios" | "android"), every dollar amount the
// user sees is marked up by 15% to cover Apple Pay / Google Play
// Billing fees. The "base" amount (web-equivalent) still drives the
// platform's revenue split — see `splitMobileSuperChatCents` in
// `src/lib/super-chats.ts`. The slider's `amount` state continues to
// be the BASE amount in dollars; we derive the displayed/charged
// amount from it. Mobile *web* (Safari/Chrome on a phone) keeps the
// web pricing — only the native wrapper bumps the price.
import { useEffect, useState } from "react";
import { X, Loader2, Wallet, CreditCard, Heart, User } from "lucide-react";
import { PhantomLogo, MetaMaskLogo } from "@/components/wallet/WalletLogos";
import { SigmaMark } from "@/components/ui/SigmaMark";
// IMPORTANT: import from the *shared* module, not from
// `@/lib/super-chats`. The full module pulls in Supabase's admin
// client which uses `next/headers` and is therefore server-only —
// dragging it into a "use client" component breaks the Pages Router
// build (TestAudioSpaceRoom imports MobileLiveLayout → composer).
import {
  applyMobileMarkup,
  MOBILE_SUPER_CHAT_DISCLAIMER,
  splitMobileSuperChatCents,
} from "@/lib/super-chats-shared";
import { isMobileAppPlatform } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";

const QUICK_AMOUNTS = [5, 10, 20, 50, 100] as const;
const MAX_USD = 5000;
const CREATOR_PCT = 75;

/** Render a USD amount as a string. Whole-dollar values render
 *  without decimals ($100), fractional values render with two
 *  decimals ($5.75) — keeps the big number tile clean while still
 *  showing the fractional cents that mobile markup introduces. */
function fmtUsd(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

export function SuperChatComposer({
  streamId,
  charityWalletAddress,
  hostUsername,
  hostWalletAddress,
  onClose,
}: {
  streamId: string;
  /** When set, an extra recipient picker appears so viewers can route
   *  the tip to the charity wallet instead of the host wallet. */
  charityWalletAddress?: string | null;
  /** Host @handle for the recipient picker copy. */
  hostUsername?: string;
  /** Host's Solana wallet — shown in the picker so viewers can verify
   *  the destination before sending. */
  hostWalletAddress?: string | null;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(20);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<null | "USDC" | "CARD">(null);
  const [error, setError] = useState<string | null>(null);
  const [recipient, setRecipient] = useState<"HOST" | "CHARITY">("HOST");
  const isCharity = recipient === "CHARITY";

  // Platform detection drives the mobile-app markup. `amount` is
  // always the BASE web-equivalent dollar value; `displayAmount` is
  // what the user actually pays (= base on web, = base × 1.15 on
  // native iOS/Android). Mobile *web* sees the web price.
  const platform = usePlatform();
  const isMobileApp = isMobileAppPlatform(platform);
  const displayAmount = isMobileApp ? applyMobileMarkup(amount) : amount;
  // Per-side breakdown (USD) — drives the green "Creator receives"
  // line. On mobile we use the dedicated mobile split so the numbers
  // match what the backend will actually record on the row:
  //   $100 base → creator $65.50, platform $15.00 (Apple/Google $34.50).
  // On web we keep the standard 75/25.
  const mobileSplit = isMobileApp
    ? splitMobileSuperChatCents(amount * 100)
    : null;
  const creatorReceivesUsd =
    mobileSplit != null
      ? mobileSplit.creatorCents / 100
      : amount * (CREATOR_PCT / 100);
  const platformFeeUsd =
    mobileSplit != null
      ? mobileSplit.platformCents / 100
      : amount * ((100 - CREATOR_PCT) / 100);

  // Lock body scroll while open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  async function payCard() {
    setError(null);
    setBusy("CARD");
    try {
      const res = await fetch(`/api/streams/${streamId}/super-chats`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          // The base (web-equivalent) amount drives the row + split
          // accounting. The backend re-derives the gross charged when
          // `clientPlatform` is "ios" / "android" (so the user pays
          // amount × 1.15) — see /api/streams/[id]/super-chats.
          amountUsd: amount,
          clientPlatform: platform,
          message:
            message.trim() ||
            `${fmtUsd(displayAmount)} super chat`,
          method: "CARD",
          recipient,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Card checkout failed");
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      }
    } catch (e: any) {
      setError(e?.message ?? "Card checkout failed");
      setBusy(null);
    }
  }

  async function payUsdc() {
    setError(null);
    setBusy("USDC");
    try {
      const initRes = await fetch(`/api/streams/${streamId}/super-chats`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          amountUsd: amount,
          clientPlatform: platform,
          message:
            message.trim() ||
            `${fmtUsd(displayAmount)} super chat`,
          method: "USDC",
          recipient,
        }),
      });
      const initData = await initRes.json();
      if (!initRes.ok) {
        throw new Error(initData.error ?? "USDC checkout failed");
      }

      const phantom =
        (window as any).phantom?.solana ?? (window as any).solana;
      if (!phantom?.isPhantom) {
        throw new Error(
          "Phantom not detected. Connect Phantom in the top sidebar or pay with card instead."
        );
      }

      const [{ Connection, PublicKey, Transaction }, splToken] =
        await Promise.all([
          import("@solana/web3.js"),
          import("@solana/spl-token"),
        ]);
      const connect = await phantom.connect();
      const sender = new PublicKey(connect.publicKey.toString());
      const mint = new PublicKey(initData.usdc.mint);
      const conn = new Connection(
        process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
          "https://api.mainnet-beta.solana.com"
      );
      const senderAta = await splToken.getAssociatedTokenAddress(mint, sender);

      // Build BOTH transfers (creator share + platform share) into one tx
      // so the split is atomic — either both legs land or neither does.
      // Falls back to the legacy single-destination payload if the API
      // didn't return the split (older /super-chats response shape).
      const split = initData.usdc.split;
      const tx = new Transaction();
      if (split) {
        const creatorRecipient = new PublicKey(split.creator.wallet);
        const platformRecipient = new PublicKey(split.platform.wallet);
        const creatorAta = await splToken.getAssociatedTokenAddress(
          mint,
          creatorRecipient
        );
        const platformAta = await splToken.getAssociatedTokenAddress(
          mint,
          platformRecipient
        );
        tx.add(
          splToken.createTransferInstruction(
            senderAta,
            creatorAta,
            sender,
            BigInt(split.creator.atomic)
          )
        );
        tx.add(
          splToken.createTransferInstruction(
            senderAta,
            platformAta,
            sender,
            BigInt(split.platform.atomic)
          )
        );
      } else {
        const recipient = new PublicKey(initData.usdc.destination);
        const recipientAta = await splToken.getAssociatedTokenAddress(
          mint,
          recipient
        );
        tx.add(
          splToken.createTransferInstruction(
            senderAta,
            recipientAta,
            sender,
            BigInt(initData.usdc.amountAtomic)
          )
        );
      }
      tx.feePayer = sender;
      const { blockhash } = await conn.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      const signed = await phantom.signAndSendTransaction(tx);
      const txHash = signed.signature ?? signed;

      const confirmRes = await fetch(
        `/api/streams/${streamId}/super-chats/${initData.superChat.id}/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ txHash }),
        }
      );
      if (!confirmRes.ok) {
        const data = await confirmRes.json().catch(() => ({}));
        throw new Error(data.error ?? "Confirmation failed");
      }
      onClose();
    } catch (e: any) {
      setError(e?.message ?? "USDC checkout failed");
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl border border-ink-500 bg-ink-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight inline-flex items-center gap-2">
            <SigmaMark size={20} />
            Sigma Super Chats
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Small, subtle disclosure — only shown inside the native
            iOS / Android wrappers (NOT mobile web). Wording is kept
            short on purpose to flag that the website is cheaper
            without disrupting the purchase flow or running afoul of
            Apple's "no aggressive in-app steering" guidance. The
            longer "Apple/Google fees" explainer lives below the
            price breakdown so the user has full context once they
            start interacting with the slider. */}
        {isMobileApp && (
          <p className="px-5 pb-2 -mt-1 text-center text-[10.5px] text-ink-500 leading-snug">
            {MOBILE_SUPER_CHAT_DISCLAIMER}
          </p>
        )}

        {/* Big amount display + creator earnings preview.
            On web: the big number IS the slider value. The breakdown
            below shows the standard 75 / 25 split.
            On native iOS / Android: the big number shows the
            marked-up gross (slider value × 1.15), so the user sees
            exactly what they'll be charged. The breakdown line uses
            the mobile split — platform takes $15 (15% of base),
            creator gets $65.50 (gross × 70% net of Apple/Google,
            minus the platform's $15) on a $100-base tip. The label
            below the price flips between "USDC" (web/desktop default
            payment) and "USD" on mobile (since IAP/Apple Pay does
            not transact in stablecoins). */}
        <div className="text-center px-5 pb-2">
          <div
            className="text-5xl font-extrabold tabular-nums leading-none"
            style={{
              textShadow:
                amount > 0
                  ? "0 0 10px rgba(74, 222, 128, 0.65), 0 0 18px rgba(74, 222, 128, 0.35)"
                  : undefined,
              color: amount > 0 ? "#4ade80" : "#94a3b8",
            }}
          >
            {fmtUsd(displayAmount)}
          </div>
          <div className="text-[11px] uppercase tracking-widest text-ink-400 font-bold mt-1">
            {isMobileApp ? "USD" : "USDC"}
          </div>
          {amount > 0 && (
            <div className="mt-2 text-[11px] text-ink-300">
              {isCharity ? (
                <>
                  Charity receives{" "}
                  <span
                    className="font-extrabold text-pink-300 tabular-nums"
                    style={{
                      textShadow: "0 0 5px rgba(244, 114, 182, 0.55)",
                    }}
                  >
                    {fmtUsd(displayAmount)}
                  </span>{" "}
                  <span className="text-ink-500">· 100% to the cause</span>
                </>
              ) : (
                <>
                  Creator receives{" "}
                  <span
                    className="font-extrabold text-green-300 tabular-nums"
                    style={{
                      textShadow: "0 0 5px rgba(74, 222, 128, 0.5)",
                    }}
                  >
                    ${creatorReceivesUsd.toFixed(2)}
                  </span>{" "}
                  <span className="text-ink-500">
                    · platform fee ${platformFeeUsd.toFixed(2)}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Recipient picker — ALWAYS visible. The HOST card is always
            selectable; the CHARITY card grays out when the host hasn't
            configured a charity wallet for this stream so viewers can
            see the feature exists but understand it's not active here.
            Both wallet addresses are shown so the viewer can verify
            exactly where their USDC is going before they sign. */}
        <div className="px-4 pb-3">
          <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold mb-2">
            Send to
          </div>
          <div className="space-y-2">
            <RecipientCard
              kind="HOST"
              selected={!isCharity}
              onSelect={() => setRecipient("HOST")}
              title={hostUsername ? `@${hostUsername}` : "Host wallet"}
              subtitle="75% to creator · 25% platform"
              wallet={hostWalletAddress ?? null}
              icon={<User size={14} />}
              accent="white"
            />
            <RecipientCard
              kind="CHARITY"
              selected={isCharity && !!charityWalletAddress}
              onSelect={() => {
                // Defense in depth — the disabled state already blocks
                // the click via aria-disabled + pointer-events.
                if (charityWalletAddress) setRecipient("CHARITY");
              }}
              title="Charity wallet"
              subtitle={
                charityWalletAddress
                  ? "100% to the cause"
                  : "Not set by host for this space"
              }
              wallet={charityWalletAddress ?? null}
              icon={<Heart size={14} fill="currentColor" />}
              accent="pink"
              disabled={!charityWalletAddress}
            />
          </div>
        </div>

        {/* Slider — operates on the BASE amount in $1 steps. The
            min/max labels show the *displayed* (post-markup) range
            on mobile so the user understands what the slider's
            extremes mean in dollars actually charged. */}
        <div className="px-5 pb-3">
          <input
            type="range"
            min={0}
            max={MAX_USD}
            step={1}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            className="w-full accent-green-400"
          />
          <div className="flex justify-between text-[10px] text-ink-500 font-bold tabular-nums">
            <span>$0</span>
            <span>
              {fmtUsd(isMobileApp ? applyMobileMarkup(MAX_USD) : MAX_USD)}
            </span>
          </div>
        </div>

        {/* Quick picks — chip labels reflect what the user pays:
            on web $5/$10/$20/$50/$100, on mobile the marked-up
            equivalents $5.75 / $11.50 / $23 / $57.50 / $115. The
            underlying state is still the BASE amount so the split
            math stays consistent regardless of platform. */}
        <div className="px-4 pb-3 flex flex-wrap gap-1.5">
          {QUICK_AMOUNTS.map((v) => {
            const chipDisplay = isMobileApp ? applyMobileMarkup(v) : v;
            return (
              <button
                key={v}
                type="button"
                onClick={() => setAmount(v)}
                className={
                  "h-8 px-3 rounded-full text-xs font-bold transition border tabular-nums " +
                  (amount === v
                    ? "bg-white text-black border-white"
                    : "bg-transparent text-ink-200 border-ink-600 hover:bg-ink-800")
                }
              >
                {fmtUsd(chipDisplay)}
              </button>
            );
          })}
        </div>

        {/* Optional message */}
        <div className="px-4 pb-3">
          <input
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Add a message (optional)"
            maxLength={200}
            className="w-full h-11 rounded-2xl bg-ink-800 border border-ink-600 px-3 text-sm text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
          />
          <div className="text-[10px] text-ink-500 text-right mt-1 tabular-nums">
            {message.length}/200
          </div>
        </div>

        {/* Send buttons — USDC primary, card secondary */}
        <div className="px-4 pb-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={payUsdc}
            disabled={busy !== null || amount <= 0}
            className="h-12 rounded-2xl bg-white text-black font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-200 transition disabled:opacity-50"
          >
            {busy === "USDC" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Wallet size={16} />
            )}
            Send USDC
          </button>
          <button
            type="button"
            onClick={payCard}
            disabled={busy !== null || amount <= 0}
            className="h-12 rounded-2xl border border-white text-white font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-800 transition disabled:opacity-50"
          >
            {busy === "CARD" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <CreditCard size={16} />
            )}
            Pay with card
          </button>
        </div>

        {/* Wallet logos legend */}
        <div className="px-4 pb-3 flex items-center gap-2 text-[11px] text-ink-400">
          <span>Connected wallet</span>
          <PhantomLogo size={14} />
          <span>Phantom</span>
          <span className="text-ink-600">·</span>
          <MetaMaskLogo size={14} />
          <span>MetaMask</span>
        </div>

        {error && (
          <div className="mx-4 mb-3 px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs">
            {error}
          </div>
        )}

        <div className="px-4 pb-4 text-[11px] text-ink-400 leading-relaxed border-t border-ink-700 pt-3 space-y-2">
          {/* Mobile-app fee explainer — only renders inside the
              wrapped iOS / Android app. On the website (including
              mobile Safari / Chrome) the user is already on the
              cheaper price, so this paragraph is omitted. */}
          {isMobileApp && (
            <p>
              <span className="font-bold text-white">
                Mobile app price includes Apple/Google fees.
              </span>{" "}
              Best price is on the website.
            </p>
          )}
          <p>
            <span className="font-bold text-white">Disclaimer.</span>{" "}
            Creators receive 75% of Super Chat payments. The platform takes 25%.
            Payments are processed via USDC or Stripe card and may be subject
            to network fees. Cryptocurrency is volatile — only contribute what
            you can afford to lose. Super Chats are non-refundable once paid.
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * One recipient option inside the Send-to picker. Renders as a full-width
 * card with a colored radio dot, an icon, the option title, the split
 * description, and the truncated wallet so viewers can verify the
 * destination at a glance before sending.
 */
function RecipientCard({
  kind,
  selected,
  onSelect,
  title,
  subtitle,
  wallet,
  icon,
  accent,
  disabled = false,
}: {
  kind: "HOST" | "CHARITY";
  selected: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
  wallet: string | null;
  icon: React.ReactNode;
  accent: "white" | "pink";
  /** When true, the card is dimmed + non-interactive so viewers can
   *  see the option exists but understand it's not selectable here. */
  disabled?: boolean;
}) {
  // Border + radio-dot color flip with the accent so HOST reads as the
  // neutral default and CHARITY reads as the pink "do good" path.
  const borderSelected =
    accent === "pink" ? "border-pink-400" : "border-white";
  const dotSelected = accent === "pink" ? "bg-pink-400" : "bg-white";
  const iconColor =
    selected && accent === "pink" ? "text-pink-300" : "text-white";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={onSelect}
      title={disabled ? "Not available for this space" : undefined}
      className={
        "w-full text-left rounded-2xl border bg-ink-900/50 px-3 py-2.5 transition flex items-start gap-3 " +
        (disabled
          ? "border-ink-800 opacity-50 cursor-not-allowed"
          : selected
            ? `${borderSelected} bg-ink-800`
            : "border-ink-700 hover:border-ink-500")
      }
    >
      {/* Radio indicator */}
      <span
        className={
          "shrink-0 mt-0.5 h-4 w-4 rounded-full border-2 inline-flex items-center justify-center transition " +
          (disabled
            ? "border-ink-700"
            : selected
              ? borderSelected
              : "border-ink-500")
        }
      >
        {selected && !disabled && (
          <span className={"h-2 w-2 rounded-full " + dotSelected} />
        )}
      </span>

      {/* Body */}
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-bold text-white">
          <span className={iconColor}>{icon}</span>
          {title}
          {disabled && (
            <span className="ml-1 text-[9px] uppercase tracking-wider font-extrabold px-1.5 py-px rounded-full border border-ink-600 text-ink-400 bg-ink-800 leading-none">
              Unavailable
            </span>
          )}
        </span>
        <span className="block text-[11px] text-ink-400 mt-0.5">
          {subtitle}
        </span>
        {wallet ? (
          <code className="block mt-1 font-mono text-[11px] text-ink-200 truncate">
            {wallet.slice(0, 8)}…{wallet.slice(-8)}
          </code>
        ) : (
          <span className="block mt-1 text-[11px] text-ink-500 italic">
            {kind === "HOST"
              ? "Host hasn't set a personal wallet — falls back to platform treasury."
              : "Host hasn't added a charity wallet for this space yet."}
          </span>
        )}
      </span>
    </button>
  );
}
