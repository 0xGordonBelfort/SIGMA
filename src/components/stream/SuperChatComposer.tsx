"use client";

// Super Chat composer — opens from a button in the live space.
//
// Slider: $0–$5000 USDC, with quick-pick chips ($5/$10/$20/$50/$100).
// Pay path: USDC signed by the Sigma Wallet (Phantom as a fallback), or
// Stripe Checkout (kill-switched server-side until its webhook fulfils). The amount is sent to /api/streams/[id]/super-chats which returns
// either a Stripe Checkout URL (CARD path) or a destination + amountAtomic
// for the client to sign and send (USDC path). Once the transfer is
// CONFIRMED on chain we POST /api/streams/[id]/super-chats/[scid]/confirm
// with the signature, retrying the SAME row on lag (never re-signing).
//
// Mobile-app pricing
// ------------------
// When the composer is rendered inside our wrapped iOS / Android app
// (`usePlatform()` returns "ios" | "android"), the CARD price is marked up
// by 15% to cover Apple Pay / Google Play Billing fees. USDC is never
// marked up (no store is involved in an on-chain transfer). For card, the
// "base" amount (web-equivalent) still drives the platform's revenue split —
// see `splitMobileSuperChatCents` in `src/lib/super-chats.ts`. The slider's `amount` state continues to
// be the BASE amount in dollars; we derive the displayed/charged
// amount from it. Mobile *web* (Safari/Chrome on a phone) keeps the
// web pricing — only the native wrapper bumps the price.
import { useEffect, useRef, useState } from "react";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { X, Loader2, Wallet, CreditCard, Heart, User } from "lucide-react";
import { PhantomLogo } from "@/components/wallet/WalletLogos";
import { SigmaMark } from "@/components/ui/SigmaMark";
// IMPORTANT: import from the *shared* module, not from
// `@/lib/super-chats`. The full module pulls in Supabase's admin
// client which uses `next/headers` and is therefore server-only —
// dragging it into a "use client" component breaks the Pages Router
// build (TestAudioSpaceRoom imports MobileLiveLayout → composer).
import {
  applyMobileMarkup,
  MOBILE_SUPER_CHAT_DISCLAIMER,
} from "@/lib/super-chats-shared";
import { isMobileAppPlatform } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";

const QUICK_AMOUNTS = [5, 10, 20, 50, 100] as const;
const MAX_USD = 5000;
const CREATOR_PCT = 75;
/** How long to wait for the transfer to reach "confirmed" before giving
 *  up on this attempt (the pending tip is kept and resumed — see below). */
const CONFIRM_TIMEOUT_MS = 90_000;
/** Backoff between confirm POSTs while the RPC catches up (402/502). */
const CONFIRM_RETRY_DELAYS_MS = [0, 2_000, 4_000, 8_000, 15_000];

/** A USDC tip whose transfer was SENT but whose confirm has not landed yet.
 *  Persisted per stream so a reload / closed sheet resumes confirm against
 *  the SAME super chat row instead of the viewer paying a second time. */
type PendingTip = {
  scid: string;
  txHash: string;
  /** Last block height the signed blockhash was valid for. Once the chain
   *  is past it and the signature is still unknown, the transfer can
   *  never land. Absent on entries written before this field existed. */
  lastValidBlockHeight?: number;
  /** When the transfer was sent (ms). Bounds how long an entry may lock
   *  the composer when the block height can't be checked. */
  sentAt?: number;
};
const pendingKey = (streamId: string) => `sigma:superchat-pending:${streamId}`;
function readPending(streamId: string): PendingTip | null {
  try {
    const raw = window.localStorage.getItem(pendingKey(streamId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PendingTip>;
    if (typeof v.scid !== "string" || typeof v.txHash !== "string") return null;
    return {
      scid: v.scid,
      txHash: v.txHash,
      lastValidBlockHeight:
        typeof v.lastValidBlockHeight === "number" ? v.lastValidBlockHeight : undefined,
      sentAt: typeof v.sentAt === "number" ? v.sentAt : undefined,
    };
  } catch {
    return null;
  }
}
function writePending(streamId: string, tip: PendingTip | null) {
  try {
    if (tip) window.localStorage.setItem(pendingKey(streamId), JSON.stringify(tip));
    else window.localStorage.removeItem(pendingKey(streamId));
  } catch {
    /* storage unavailable — the in-memory retry still runs */
  }
}

class ConfirmPendingError extends Error {}

/** A pending entry older than this, whose confirm still can't verify, no
 *  longer locks the composer (see settlePendingStatus). */
const PENDING_MAX_AGE_MS = 5 * 60_000;

/** What the chain says about a pending tip whose confirm hasn't verified:
 *  - "dropped": the transfer never landed (unknown past its blockhash's
 *    last valid height, or failed on chain) — nothing was charged.
 *  - "landed-unverified": it landed but the server still won't verify it
 *    after PENDING_MAX_AGE_MS — stop locking; the viewer keeps the
 *    signature to raise with support.
 *  - "pending": may still land / verify — keep resuming. */
async function settlePendingStatus(
  tip: PendingTip
): Promise<"dropped" | "landed-unverified" | "pending"> {
  try {
    const { Connection } = await import("@solana/web3.js");
    const conn = new Connection(SOLANA_RPC_URL, "confirmed");
    const { value } = await conn.getSignatureStatus(tip.txHash, {
      searchTransactionHistory: true,
    });
    const aged =
      typeof tip.sentAt === "number"
        ? Date.now() - tip.sentAt > PENDING_MAX_AGE_MS
        : // Legacy entry (no timestamp): treat as aged — it predates this
          // check and has been locking the composer since.
          true;
    if (value) {
      if (value.err) return "dropped";
      return aged ? "landed-unverified" : "pending";
    }
    if (typeof tip.lastValidBlockHeight === "number") {
      const height = await conn.getBlockHeight("confirmed");
      return height > tip.lastValidBlockHeight ? "dropped" : "pending";
    }
    return aged ? "dropped" : "pending";
  } catch {
    // RPC unreachable — can't tell; keep the entry.
    return "pending";
  }
}

/** Resume an unconfirmed tip: retry confirm, and when it still can't
 *  verify, ask the chain whether the transfer can ever land. Resolves to a
 *  viewer-facing message (null = confirmed) and clears the entry whenever
 *  it stops being worth resuming. */
async function resumePending(
  streamId: string,
  tip: PendingTip
): Promise<{ done: boolean; message: string | null }> {
  try {
    await confirmWithRetry(streamId, tip);
    return { done: true, message: null };
  } catch (e: unknown) {
    if (!(e instanceof ConfirmPendingError)) {
      return {
        done: true,
        message: `Your last Super Chat couldn't be confirmed (${e instanceof Error ? e.message : "error"}).`,
      };
    }
    const status = await settlePendingStatus(tip);
    if (status === "dropped") {
      writePending(streamId, null);
      return {
        done: true,
        message:
          "Your last Super Chat transfer never landed on-chain — nothing was charged. You can send it again.",
      };
    }
    if (status === "landed-unverified") {
      writePending(streamId, null);
      return {
        done: true,
        message: `Your last Super Chat transfer landed but couldn't be verified. Contact support with signature ${tip.txHash.slice(0, 12)}… before sending again.`,
      };
    }
    return {
      done: false,
      message:
        "Your last Super Chat is still settling on-chain. It will be confirmed the next time you open this — don't send it again.",
    };
  }
}

/** POST confirm for an already-sent transfer, retrying with backoff while
 *  the chain/RPC has not caught up (402 PAYMENT_NOT_VERIFIED, 502
 *  VERIFICATION_UNAVAILABLE). Never re-signs — the same scid + signature are
 *  re-presented, so it can never charge twice. */
async function confirmWithRetry(
  streamId: string,
  tip: PendingTip
): Promise<void> {
  let lastError = "Confirmation failed";
  for (const delay of CONFIRM_RETRY_DELAYS_MS) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    let res: Response;
    try {
      res = await fetch(
        `/api/streams/${streamId}/super-chats/${tip.scid}/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ txHash: tip.txHash }),
        }
      );
    } catch {
      lastError = "Network error";
      continue;
    }
    if (res.ok) {
      writePending(streamId, null);
      return;
    }
    const data = await res.json().catch(() => ({}));
    lastError = data.error ?? "Confirmation failed";
    if (res.status === 402 || res.status === 502 || res.status >= 503) continue;
    // Any other refusal is final for this signature — stop resuming it.
    writePending(streamId, null);
    throw new Error(lastError);
  }
  throw new ConfirmPendingError(lastError);
}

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
  // always the BASE web-equivalent dollar value. The 15% markup exists to
  // cover the Apple/Google store fee, which only applies to the CARD rail
  // (in-app billing) — an on-chain USDC transfer pays no store, so USDC is
  // always priced and split at base (75/25), on every platform. The card
  // price on native iOS/Android is shown on the card button.
  const platform = usePlatform();
  const isMobileApp = isMobileAppPlatform(platform);
  const displayAmount = amount;
  const cardAmount = isMobileApp ? applyMobileMarkup(amount) : amount;
  const creatorReceivesUsd = amount * (CREATOR_PCT / 100);
  const platformFeeUsd = amount * ((100 - CREATOR_PCT) / 100);

  // What the server will actually do, read from GET …/super-chats: whether
  // the CARD rail is switched on (it answers 503 CARD_CHECKOUT_DISABLED
  // otherwise) and where a HOST tip's creator leg goes (null = the host has
  // no payout wallet, so the server routes it to the platform treasury).
  // Card stays hidden until the server says it's on.
  const [cardEnabled, setCardEnabled] = useState(false);
  const [hostPayoutConfigured, setHostPayoutConfigured] = useState<
    boolean | undefined
  >(undefined);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/streams/${streamId}/super-chats`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { cardEnabled?: boolean; hostPayoutConfigured?: boolean } | null) => {
        if (cancelled || !d) return;
        setCardEnabled(d.cardEnabled === true);
        if (typeof d.hostPayoutConfigured === "boolean") {
          setHostPayoutConfigured(d.hostPayoutConfigured);
        }
      })
      .catch(() => {
        // Unanswered: the card rail stays hidden, the safe default (see
        // the note above).
      });
    return () => {
      cancelled = true;
    };
  }, [streamId]);

  // A tip sent earlier whose confirm never landed (tab closed, RPC lag):
  // resume it against the SAME row on open instead of letting the viewer
  // pay again.
  const [resuming, setResuming] = useState(false);
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    const pending = readPending(streamId);
    if (!pending) return;
    setResuming(true);
    resumePending(streamId, pending).then(({ message }) => {
      setResuming(false);
      setError(message);
    });
  }, [streamId]);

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
            `${fmtUsd(cardAmount)} super chat`,
          method: "CARD",
          recipient,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === "CARD_CHECKOUT_DISABLED") setCardEnabled(false);
        throw new Error(data.detail ?? "Card checkout failed");
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Card checkout failed");
      setBusy(null);
    }
  }

  async function payUsdc() {
    const stale = readPending(streamId);
    if (stale) {
      // Re-check rather than refusing outright: an entry whose transfer
      // expired or failed is cleared here and the new payment proceeds.
      setBusy("USDC");
      const { done, message } = await resumePending(streamId, stale);
      setBusy(null);
      if (!done || readPending(streamId)) {
        setError(
          message ??
            "Your last Super Chat is still being confirmed — close and reopen this in a moment instead of sending it again."
        );
        return;
      }
      // Resolved (confirmed, dropped or handed to support): say why and let
      // the viewer press Send again deliberately for a new tip.
      setError(
        message ?? "Your last Super Chat just confirmed. Press Send again for a new one."
      );
      return;
    }
    setError(null);
    setBusy("USDC");
    let sent: PendingTip | null = null;
    try {
      const [
        { Connection, PublicKey, Transaction },
        splToken,
      ] = await Promise.all([
        import("@solana/web3.js"),
        import("@solana/spl-token"),
      ]);

      // Signer: the Sigma Wallet (embedded, published by SigmaWalletBridge)
      // first — the wallet every other USDC rail signs with — and the
      // Phantom extension only as a fallback for accounts without one.
      const sigmaSigner = readWindowSigner();
      type PhantomLike = {
        isPhantom?: boolean;
        connect: () => Promise<{ publicKey: { toString(): string } }>;
        signAndSendTransaction: (
          tx: InstanceType<typeof Transaction>
        ) => Promise<{ signature?: string } | string>;
      };
      const w = window as unknown as {
        phantom?: { solana?: PhantomLike };
        solana?: PhantomLike;
      };
      const phantom = sigmaSigner ? null : (w.phantom?.solana ?? w.solana ?? null);
      if (!sigmaSigner && !phantom?.isPhantom) {
        throw new Error(
          "No wallet ready to sign. Sign in to your Sigma Wallet (or connect Phantom) and try again."
        );
      }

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

      const sender = sigmaSigner
        ? new PublicKey(sigmaSigner.address)
        : new PublicKey((await phantom!.connect()).publicKey.toString());
      const mint = new PublicKey(initData.usdc.mint);
      const conn = new Connection(SOLANA_RPC_URL, "confirmed");
      const senderAta = splToken.getAssociatedTokenAddressSync(mint, sender);

      // Build every leg (creator share + platform share, or the single
      // charity leg) into ONE tx so the split is atomic. Each destination's
      // USDC account is created idempotently first (payer = sender): a
      // creator whose payout wallet has never held USDC has no token
      // account, and a bare transfer to it fails in simulation.
      const split = initData.usdc.split;
      const legs: { wallet: string; atomic: number }[] = split
        ? [split.creator, split.platform]
        : [
            {
              wallet: initData.usdc.destination,
              atomic: initData.usdc.amountAtomic,
            },
          ];
      const tx = new Transaction();
      for (const leg of legs) {
        if (!leg || !(Number(leg.atomic) > 0)) continue;
        const owner = new PublicKey(leg.wallet);
        const destAta = splToken.getAssociatedTokenAddressSync(
          mint,
          owner,
          true
        );
        tx.add(
          splToken.createAssociatedTokenAccountIdempotentInstruction(
            sender,
            destAta,
            owner,
            mint
          )
        );
        tx.add(
          splToken.createTransferInstruction(
            senderAta,
            destAta,
            sender,
            BigInt(Math.round(Number(leg.atomic)))
          )
        );
      }
      tx.feePayer = sender;
      const latest = await conn.getLatestBlockhash("confirmed");
      tx.recentBlockhash = latest.blockhash;

      let txHash: string;
      if (sigmaSigner) {
        const signed = await sigmaSigner.signTransaction(tx);
        txHash = await conn.sendRawTransaction(signed.serialize(), {
          preflightCommitment: "confirmed",
        });
      } else {
        const signedRes = await phantom!.signAndSendTransaction(tx);
        txHash =
          typeof signedRes === "string" ? signedRes : String(signedRes.signature);
      }
      // From here on money may have moved: remember the row + signature so
      // a failure below resumes confirm instead of inviting a second payment.
      sent = {
        scid: initData.superChat.id,
        txHash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
        sentAt: Date.now(),
      };
      writePending(streamId, sent);

      // Wait for the transfer to land before asking the server to verify
      // it — a just-submitted signature reads as null on the RPC and the
      // confirm route would answer PAYMENT_NOT_VERIFIED.
      const conf = await Promise.race([
        conn.confirmTransaction(
          {
            signature: txHash,
            blockhash: latest.blockhash,
            lastValidBlockHeight: latest.lastValidBlockHeight,
          },
          "confirmed"
        ),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new ConfirmPendingError("Confirmation timed out")),
            CONFIRM_TIMEOUT_MS
          )
        ),
      ]);
      if (conf.value.err) {
        // Failed on chain — nothing moved; this row can never verify.
        writePending(streamId, null);
        sent = null;
        throw new Error("The transfer failed on-chain. Nothing was charged.");
      }

      await confirmWithRetry(streamId, sent);
      onClose();
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string } | null;
      // Expiry is checked FIRST: the pending entry already exists by the
      // time confirmTransaction throws. But confirmTransaction's block-height
      // strategy throws as soon as the polled height passes
      // lastValidBlockHeight WITHOUT a final signature check — a transfer
      // that landed but whose websocket notification was missed (or lost
      // the race at the boundary) also lands here. So ask the chain before
      // promising "nothing was charged": only a "dropped" verdict clears the
      // entry; a found signature resumes confirm like the timeout path.
      const expired =
        e?.name === "TransactionExpiredBlockheightExceededError" ||
        (typeof e?.message === "string" &&
          /block height exceeded|has expired/i.test(e.message));
      if (expired && !sent) {
        // Never reached the send — no signature, nothing could have moved.
        setError(
          "The transaction expired before it was sent — nothing was charged. You can safely try again."
        );
      } else if (expired && sent) {
        const status = await settlePendingStatus(sent);
        if (status === "dropped") {
          writePending(streamId, null);
          setError(
            "The transaction expired before confirming — nothing was charged. You can safely try again."
          );
        } else {
          // Signature found on chain (or the RPC couldn't tell): keep the
          // pending entry and try to confirm the SAME row + signature.
          try {
            await confirmWithRetry(streamId, sent);
            onClose();
            return;
          } catch (confirmErr: unknown) {
            if (confirmErr instanceof ConfirmPendingError) {
              setError(
                "Your payment was sent and is still settling. Don't send it again — reopen Super Chats in a minute and it will be confirmed automatically."
              );
            } else {
              setError(
                confirmErr instanceof Error
                  ? confirmErr.message
                  : "USDC checkout failed"
              );
            }
          }
        }
      } else if (sent && readPending(streamId)) {
        // Timed out or confirm couldn't verify yet: ask the chain whether
        // the transfer can still land before promising it will.
        const status = await settlePendingStatus(sent);
        if (status === "dropped") {
          writePending(streamId, null);
          setError(
            "The transfer didn't land on-chain — nothing was charged. You can safely try again."
          );
        } else {
          setError(
            "Your payment was sent and is still settling. Don't send it again — reopen Super Chats in a minute and it will be confirmed automatically."
          );
        }
      } else {
        setError(e?.message ?? "USDC checkout failed");
      }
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
        {isMobileApp && cardEnabled && (
          <p className="px-5 pb-2 -mt-1 text-center text-[10.5px] text-ink-500 leading-snug">
            {MOBILE_SUPER_CHAT_DISCLAIMER}
          </p>
        )}

        {/* Big amount display + creator earnings preview. The big number
            is the USDC amount (= the slider value on every platform — an
            on-chain transfer pays no app-store fee, so there is no mobile
            markup on this rail). The breakdown shows the 75 / 25 split the
            server quotes for USDC. The card price, which IS marked up inside
            the native iOS / Android wrapper, is shown on the card button. */}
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
            USDC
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
              hostPayout={
                hostPayoutConfigured === undefined
                  ? "unknown"
                  : hostPayoutConfigured
                    ? "configured"
                    : "treasury"
              }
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
              {fmtUsd(MAX_USD)}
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
            const chipDisplay = v;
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
        <div
          className={
            "px-4 pb-2 grid gap-2 " + (cardEnabled ? "grid-cols-2" : "grid-cols-1")
          }
        >
          <button
            type="button"
            onClick={payUsdc}
            disabled={busy !== null || resuming || amount <= 0}
            className="h-12 rounded-2xl bg-white text-black font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-200 transition disabled:opacity-50"
          >
            {busy === "USDC" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Wallet size={16} />
            )}
            Send USDC
          </button>
          {cardEnabled && (
          <button
            type="button"
            onClick={payCard}
            disabled={busy !== null || resuming || amount <= 0}
            className="h-12 rounded-2xl border border-white text-white font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-800 transition disabled:opacity-50"
          >
            {busy === "CARD" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <CreditCard size={16} />
            )}
            {isMobileApp ? `Card ${fmtUsd(cardAmount)}` : "Pay with card"}
          </button>
          )}
        </div>

        {/* Signer legend — payUsdc signs with the Sigma Wallet and falls
            back to Phantom only without one. (An EVM wallet can't sign an
            SPL transfer, so none is listed.) */}
        <div className="px-4 pb-3 flex items-center gap-2 text-[11px] text-ink-400">
          <span>Signs with</span>
          <SigmaMark size={14} />
          <span>Sigma Wallet</span>
          <span className="text-ink-600">·</span>
          <PhantomLogo size={14} />
          <span>Phantom fallback</span>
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
          {isMobileApp && cardEnabled && (
            <p>
              <span className="font-bold text-white">
                Card price in the mobile app includes Apple/Google fees.
              </span>{" "}
              USDC tips are priced the same everywhere.
            </p>
          )}
          <p>
            <span className="font-bold text-white">Disclaimer.</span>{" "}
            Creators receive 75% of Super Chat payments. The platform takes 25%.
            {cardEnabled
              ? " Payments are processed via USDC or Stripe card and may be subject to network fees."
              : " Payments are sent in USDC on Solana and may be subject to network fees."}{" "}
            Cryptocurrency is volatile — only contribute what you can afford to lose. Super Chats are non-refundable once paid.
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
  hostPayout = "configured",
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
  /** HOST only, when no address is shown: where the creator leg goes —
   *  the host's payout wallet, the platform treasury (host has none), or
   *  not known yet. The copy must not claim a destination it can't back. */
  hostPayout?: "configured" | "treasury" | "unknown";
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
              ? hostPayout === "configured"
                ? "Paid to the host's payout wallet."
                : hostPayout === "treasury"
                  ? "Host has no payout wallet yet — the creator share goes to the Sigma treasury."
                  : "Paid to the host's payout wallet, or the Sigma treasury if they haven't set one."
              : "Host hasn't added a charity wallet for this space yet."}
          </span>
        )}
      </span>
    </button>
  );
}
