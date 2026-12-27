"use client";

// Single-product card on the public merch storefront. Click the price
// button → opens a small payment-method modal with USDC (Phantom) and
// Stripe (card) options. Mirrors the org checkout + super chat patterns.
import { useState } from "react";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { Loader2, Wallet, CreditCard, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { PhantomLogo, MetaMaskLogo } from "@/components/wallet/WalletLogos";

interface Item {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceUsdCents: number;
  stripeProductId: string | null;
}

const UNAVAILABLE_NOTE =
  "Checkout isn't open for this drop yet, so nothing can be charged. Follow the store for the go-live announcement.";

/** Buyer-facing copy for the error codes POST /api/merch/[id]/checkout can
 *  return. The raw code used to be thrown at the shopper verbatim — every one
 *  of these is a server-side condition the buyer can neither read nor fix. */
const ERROR_COPY: Record<string, string> = {
  MERCH_CHECKOUT_DISABLED: UNAVAILABLE_NOTE,
  ITEM_UNAVAILABLE: "This item is no longer available.",
  USDC_NOT_CONFIGURED:
    "USDC payments aren't available right now — try paying by card.",
  UNAUTHORIZED: "Sign in to complete your purchase.",
  INVALID_BODY: "Something went wrong starting checkout — please try again.",
};

function messageFor(code: unknown, fallback: string): string {
  return (typeof code === "string" && ERROR_COPY[code]) || fallback;
}

export function MerchCheckoutCard({
  item,
  checkoutEnabled,
}: {
  item: Item;
  /** Server-resolved MERCH_CHECKOUT_ENABLED. The route hard-503s when it is
   *  off (one-time merch payments have nowhere to be recorded), so the
   *  storefront must not render a live Buy button the buyer can't complete. */
  checkoutEnabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<null | "CARD" | "USDC">(null);
  const [error, setError] = useState<string | null>(null);
  // Starts from the server's answer, but a mid-session flip (or a stale page)
  // is caught at click time too — the route is the authority, not this prop.
  const [unavailable, setUnavailable] = useState(!checkoutEnabled);

  /** Shared failure handling: turn a response into buyer-readable copy, and
   *  latch the unavailable state so the Buy button stops inviting clicks. */
  function failure(res: Response, data: any, fallback: string): Error {
    if (data?.error === "MERCH_CHECKOUT_DISABLED" || res.status === 503) {
      setUnavailable(true);
      return new Error(UNAVAILABLE_NOTE);
    }
    return new Error(messageFor(data?.error, fallback));
  }

  async function payCard() {
    setError(null);
    setBusy("CARD");
    try {
      const res = await fetch(`/api/merch/${item.id}/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "CARD" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw failure(res, data, "Card checkout failed");
      if (data.checkoutUrl) window.location.href = data.checkoutUrl;
    } catch (e: any) {
      setError(e?.message ?? "Card checkout failed");
      setBusy(null);
    }
  }

  async function payUsdc() {
    setError(null);
    setBusy("USDC");
    try {
      const initRes = await fetch(`/api/merch/${item.id}/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "USDC" }),
      });
      const initData = await initRes.json().catch(() => ({}));
      if (!initRes.ok) {
        throw failure(initRes, initData, "USDC checkout failed");
      }

      const phantom =
        (window as any).phantom?.solana ?? (window as any).solana;
      if (!phantom?.isPhantom) {
        throw new Error(
          "Phantom not detected — install Phantom or pay with card."
        );
      }

      const [{ Connection, PublicKey, Transaction }, splToken] =
        await Promise.all([
          import("@solana/web3.js"),
          import("@solana/spl-token"),
        ]);
      const connect = await phantom.connect();
      const sender = new PublicKey(connect.publicKey.toString());
      const recipient = new PublicKey(initData.usdc.destination);
      const mint = new PublicKey(initData.usdc.mint);
      const conn = new Connection(SOLANA_RPC_URL);
      const senderAta = await splToken.getAssociatedTokenAddress(mint, sender);
      const recipientAta = await splToken.getAssociatedTokenAddress(
        mint,
        recipient
      );
      const tx = new Transaction().add(
        splToken.createTransferInstruction(
          senderAta,
          recipientAta,
          sender,
          BigInt(initData.usdc.amountAtomic)
        )
      );
      tx.feePayer = sender;
      const { blockhash } = await conn.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      await phantom.signAndSendTransaction(tx);
      // Land on the success URL just like the card path.
      window.location.href = `/merch?bought=${item.id}`;
    } catch (e: any) {
      setError(e?.message ?? "USDC checkout failed");
      setBusy(null);
    }
  }

  return (
    <>
      <article className="rounded-2xl border border-ink-600 overflow-hidden bg-ink-900/40 hover:border-white transition flex flex-col">
        <div className="aspect-[4/3] bg-ink-800 relative">
          {item.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.imageUrl}
              alt={item.name}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-ink-500 text-xs">
              No image
            </div>
          )}
        </div>
        <div className="p-3 flex-1 flex flex-col gap-2">
          <div className="font-bold leading-tight">{item.name}</div>
          {item.description && (
            <p className="text-[12px] text-ink-400 leading-snug line-clamp-3">
              {item.description}
            </p>
          )}
          <button
            type="button"
            onClick={() => setOpen(true)}
            disabled={unavailable}
            title={unavailable ? UNAVAILABLE_NOTE : undefined}
            className={cn(
              "mt-auto h-10 rounded-full font-bold text-sm transition inline-flex items-center justify-center gap-1.5",
              unavailable
                ? "bg-ink-800 border border-ink-600 text-ink-400 cursor-not-allowed"
                : "bg-white text-black hover:bg-ink-200"
            )}
          >
            ${(item.priceUsdCents / 100).toFixed(2)} ·{" "}
            {unavailable ? "Checkout unavailable" : "Buy"}
          </button>
          {unavailable && (
            <p className="text-[11px] text-ink-500 leading-snug">
              <PhoneWords desk={UNAVAILABLE_NOTE} phone="This drop isn't on sale right now." />
            </p>
          )}
        </div>
      </article>

      {open && (
        <div
          className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="w-full max-w-sm rounded-3xl border border-ink-500 bg-ink-800 overflow-hidden">
            <div className="flex items-center justify-between px-5 pt-4 pb-3">
              <h2 className="text-lg font-extrabold tracking-tight">
                Checkout
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="px-5 pb-3">
              <div className="rounded-2xl border border-ink-700 bg-ink-900 p-3 flex items-center gap-3">
                {item.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    className="w-12 h-12 rounded-md object-cover border border-ink-600"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md bg-ink-800 border border-ink-600" />
                )}
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-sm truncate">{item.name}</div>
                  <div className="text-[11px] text-ink-400">
                    ${(item.priceUsdCents / 100).toFixed(2)} · USDC or card
                  </div>
                </div>
              </div>
            </div>
            <div className="px-4 pb-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={payUsdc}
                disabled={busy !== null || unavailable}
                className="h-12 rounded-2xl bg-white text-black font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-200 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy === "USDC" ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Wallet size={16} />
                )}
                Pay with USDC
              </button>
              <button
                type="button"
                onClick={payCard}
                disabled={busy !== null || unavailable}
                className="h-12 rounded-2xl border border-white text-white font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-800 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy === "CARD" ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <CreditCard size={16} />
                )}
                Pay with card
              </button>
            </div>
            <div className="px-4 pb-3 flex items-center gap-2 text-[11px] text-ink-400">
              <span>Connected wallet</span>
              <PhantomLogo size={14} />
              <span>Phantom</span>
              <span className="text-ink-600">·</span>
              <MetaMaskLogo size={14} />
              <span>MetaMask</span>
            </div>
            {/* "Unavailable" is a state, not a failure — render it as a neutral
                notice so a shopper isn't told their purchase errored when no
                purchase was ever attempted. Genuine failures keep the red box. */}
            {unavailable ? (
              <div className="mx-4 mb-3 px-3 py-2 rounded-xl border border-ink-600 bg-ink-900 text-ink-300 text-xs leading-snug">
                <span className="font-bold text-white">
                  Checkout unavailable
                </span>{" "}
                — <PhoneWords desk={UNAVAILABLE_NOTE} phone="This drop isn't on sale right now." />
              </div>
            ) : (
              error && (
                <div className="mx-4 mb-3 px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs">
                  {error}
                </div>
              )
            )}
            <div className="px-4 pb-4 text-[11px] text-ink-400 leading-relaxed border-t border-ink-700 pt-3">
              Cryptocurrency is volatile. Always use caution and only spend
              what you can afford to lose. Refunds and shipping are subject
              to the store's policy.
            </div>
          </div>
        </div>
      )}
    </>
  );
}
