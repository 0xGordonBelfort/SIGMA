"use client";

// On-chain List form — shown by DiamondListModal when DIAMONDS_ONCHAIN is on.
// Lists a SPECIFIC compressed-NFT the connected wallet owns: pick one of your
// diamonds (fetched from DAS), set a SOL price, and List — which delegates the
// leaf to the Listing PDA AND records the listing in one wallet-signed tx
// (useDiamondSettlement().listDiamond). The demo tier-based form (DiamondSellForm)
// is used when the flag is off.
import { useEffect, useMemo, useState } from "react";
import { Gem, Loader2 } from "lucide-react";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import { getAsset, getAssetsByOwner, dasAssetToDiamond } from "@/lib/diamonds/onchain/dasClient";
import type { DiamondNft } from "@/lib/diamonds/onchain/types";
import { useDiamondSettlement } from "@/lib/diamonds/onchain/useDiamondSettlement";
import { deriveListing } from "@/lib/diamonds/onchain/settlement";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

/** getMultipleAccountsInfo takes at most 100 keys per call. */
const PDA_BATCH = 100;

/**
 * Asset ids whose Listing PDA account is LIVE on chain. The delegate alone is
 * not proof of an open listing: cancel_listing closes the PDA but never
 * revokes the leaf delegate, so a cancelled diamond still points at the (now
 * closed) PDA address and must stay listable — list_diamond re-inits the PDA
 * and re-delegates from the DAS-reported previous delegate.
 */
async function liveListingAssetIds(connection: Connection, assetIds: string[]): Promise<Set<string>> {
  const live = new Set<string>();
  const keyed: { id: string; pda: PublicKey }[] = [];
  for (const id of assetIds) {
    try {
      keyed.push({ id, pda: deriveListing(new PublicKey(id))[0] });
    } catch {
      // Not a valid pubkey — nothing to exclude.
    }
  }
  for (let i = 0; i < keyed.length; i += PDA_BATCH) {
    const chunk = keyed.slice(i, i + PDA_BATCH);
    const infos = await connection.getMultipleAccountsInfo(chunk.map((k) => k.pda));
    infos.forEach((info, j) => {
      if (info && info.lamports > 0 && info.data.length > 0) live.add(chunk[j].id);
    });
  }
  return live;
}

const INPUT_CLASS =
  "h-11 w-full rounded-xl border border-ink-600 bg-ink-900 px-3.5 text-sm font-semibold tabular-nums text-white placeholder:text-ink-500 transition focus:border-white focus:outline-none";

function walletAddress(): string | null {
  if (typeof globalThis === "undefined") return null;
  return (globalThis as { __sigmaWalletSigner__?: { address?: string } | null })
    .__sigmaWalletSigner__?.address ?? null;
}

/** A just-delivered Vault win may not be in DAS's owner index yet — re-read a few
 *  times before giving up on preselecting it. */
const INDEX_RETRIES = 4;
const INDEX_RETRY_MS = 4000;

/** DAS indexes a confirmed Bubblegum delegate a few seconds late, and the
 *  server grid only shows a listing whose asset DAS reports as delegated to
 *  its Listing PDA. Refreshing the (30s-cached) grid the instant the tx
 *  confirms would cache the new listing as invisible — so wait for DAS to
 *  catch up first (bounded; refresh anyway at the end). */
const DELEGATE_POLL_MS = 2000;
const DELEGATE_POLL_MAX = 15; // ≈30s

async function waitForDasDelegate(assetId: PublicKey): Promise<void> {
  const want = deriveListing(assetId)[0].toBase58();
  for (let i = 0; i < DELEGATE_POLL_MAX; i += 1) {
    try {
      const asset = await getAsset(assetId.toBase58());
      if (asset.ownership?.delegate === want) return;
    } catch {
      // transient DAS error — keep polling
    }
    await new Promise((r) => setTimeout(r, DELEGATE_POLL_MS));
  }
}

export function DiamondListOnchainForm({
  onClose,
  preferredAssetId = null,
  preferredTier = null,
  onListed,
}: {
  onClose: () => void;
  /** Preselect this cNFT (the asset a Vault win just delivered). */
  preferredAssetId?: string | null;
  /** Else preselect the first owned diamond of this tier. */
  preferredTier?: DiamondTier | null;
  /** A listing landed — the parent refreshes the grid + My Listings. */
  onListed?: () => void;
}) {
  const { listDiamond, ready } = useDiamondSettlement();
  const [owned, setOwned] = useState<DiamondNft[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneSig, setDoneSig] = useState<string | null>(null);

  const address = walletAddress();

  // Load the connected wallet's diamonds from DAS.
  useEffect(() => {
    let cancelled = false;
    if (!address) {
      setOwned([]);
      return;
    }
    setOwned(null);
    setLoadError(null);
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const connection = new Connection(SOLANA_RPC_URL, "confirmed");
    const load = () => getAssetsByOwner(address)
      .then(async (list) => {
        // A diamond that is ALREADY listed (its leaf delegated to its own
        // Listing PDA AND that PDA account is live) is not offered again:
        // list_diamond would revert on the existing PDA with a raw on-chain
        // error. It is managed (cancelled) from My Listings instead. Only
        // delegated assets need the account read; a cancelled listing (PDA
        // closed, delegate left behind) stays listable.
        const delegatedToPda = list.items
          .filter((a) => {
            try {
              return a.ownership?.delegate === deriveListing(new PublicKey(a.id))[0].toBase58();
            } catch {
              return false;
            }
          })
          .map((a) => a.id);
        const live = delegatedToPda.length
          ? await liveListingAssetIds(connection, delegatedToPda)
          : new Set<string>();
        if (cancelled) return;
        const nfts = list.items
          .filter((a) => !live.has(a.id))
          .map(dasAssetToDiamond)
          .filter((d): d is DiamondNft => d !== null);
        const preferred = preferredAssetId
          ? nfts.find((d) => d.assetId === preferredAssetId)
          : undefined;
        // The won asset isn't indexed yet — keep the loading state and re-read.
        if (preferredAssetId && !preferred && attempt < INDEX_RETRIES) {
          attempt += 1;
          retryTimer = setTimeout(() => void load(), INDEX_RETRY_MS);
          return;
        }
        setOwned(nfts);
        setSelected(
          preferred?.assetId ??
            (preferredTier ? nfts.find((d) => d.tier === preferredTier)?.assetId : undefined) ??
            nfts[0]?.assetId ??
            null
        );
      })
      .catch((e) => {
        if (cancelled) return;
        setOwned([]);
        setLoadError(e instanceof Error ? e.message : "Couldn’t load your diamonds.");
      });
    void load();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [address, preferredAssetId, preferredTier]);

  // USD-first (founder 2026-08-23): the ask is TYPED in dollars; the
  // escrowed lamports are sized at the live rate (listing blocked while
  // it's down — never a guessed conversion on a money path).
  const { price: listSolUsd } = useSolUsd();
  const priceNum = Number(price) || 0;
  const priceSolNum =
    listSolUsd != null && listSolUsd > 0 ? priceNum / listSolUsd : null;
  const sel = useMemo(() => owned?.find((d) => d.assetId === selected) ?? null, [owned, selected]);
  const valid = !!sel && priceNum > 0 && priceSolNum != null && ready;

  const onList = async () => {
    if (!valid || !sel) return;
    setError(null);
    setBusy(true);
    try {
      const assetId = new PublicKey(sel.assetId);
      const { signature } = await listDiamond({
        assetId,
        priceLamports: BigInt(Math.round((priceSolNum ?? 0) * LAMPORTS_PER_SOL)),
      });
      setDoneSig(signature);
      // Refresh the grid only once DAS reflects the delegate (see
      // waitForDasDelegate); fire-and-forget so "Listed ✓" shows at once.
      void waitForDasDelegate(assetId).finally(() => onListed?.());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Listing failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[560px]">
      <div className="space-y-5 rounded-2xl border border-ink-700 bg-ink-800 p-6">
        <div>
          <h2 className="text-lg font-extrabold text-white">List a diamond for sale</h2>
          <p className="mt-1 text-sm text-ink-400">
            Pick a diamond you own and set a fixed dollar price. Listing delegates it to the
            marketplace escrow and records your ask — one signature.
          </p>
        </div>

        {doneSig ? (
          <div className="rounded-2xl bg-ink-900/60 px-4 py-5 text-center">
            <div className="text-[15px] font-extrabold text-emerald-400">Listed ✓</div>
            <p className="mt-1 text-[13px] text-ink-300">
              Your diamond is live on the marketplace.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-4 h-11 w-full rounded-xl bg-ink-700 text-[14px] font-bold text-white transition hover:bg-ink-600"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {/* Owned diamonds picker */}
            <div className="space-y-2">
              <label className="text-[13px] font-bold text-ink-200">Your diamonds</label>
              {owned === null ? (
                <div className="flex h-[88px] items-center justify-center gap-2 rounded-xl border border-ink-700 bg-ink-900 text-[13px] text-ink-400">
                  <Loader2 size={16} className="animate-spin" /> Loading your diamonds…
                </div>
              ) : owned.length === 0 ? (
                <div className="rounded-xl border border-ink-700 bg-ink-900 px-4 py-5 text-center text-[13px] text-ink-400">
                  {loadError ?? "No diamonds found in your wallet to list."}
                </div>
              ) : (
                <div className="grid max-h-[180px] grid-cols-3 gap-2 overflow-y-auto pr-1">
                  {owned.map((d) => {
                    const tm = TIERS[d.tier];
                    const active = d.assetId === selected;
                    return (
                      <button
                        key={d.assetId}
                        type="button"
                        onClick={() => setSelected(d.assetId)}
                        className="flex flex-col items-center gap-1.5 rounded-xl border bg-ink-900 px-2 py-3 transition"
                        style={{
                          borderColor: active ? `rgba(${tm.rgb},0.6)` : "rgb(38,38,46)",
                          boxShadow: active ? `inset 0 0 22px rgba(${tm.rgb},0.12)` : "none",
                        }}
                      >
                        <span style={{ color: `rgb(${tm.rgb})` }}>
                          <Gem size={26} fill="currentColor" />
                        </span>
                        <span className="text-[12px] font-bold text-white">{tm.short}</span>
                        <span className="text-[11px] font-semibold tabular-nums text-ink-400">
                          {serialTag(d.serial)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Price */}
            <div className="space-y-2">
              <label htmlFor="list-price" className="text-[13px] font-bold text-ink-200">
                Asking price
              </label>
              <div className="relative">
                <input
                  id="list-price"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="0.00"
                  className={`${INPUT_CLASS} pr-14`}
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-ink-400">
                  USD
                </span>
              </div>
              <p className="px-1 text-[12px] text-ink-500">
                You receive {priceNum > 0 ? `$${(priceNum * 0.9).toFixed(2)}` : "—"} after
                the 10% platform fee.
                {listSolUsd == null && priceNum > 0
                  ? " Live price pending — listing is paused."
                  : ""}
              </p>
            </div>

            <button
              type="button"
              onClick={onList}
              disabled={!valid || busy}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-bold text-black transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
              style={
                sel
                  ? { background: `rgb(${TIERS[sel.tier].rgb})` }
                  : { background: "rgb(64,64,72)" }
              }
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Listing…
                </>
              ) : (
                "List for sale"
              )}
            </button>
            {!ready ? (
              <p className="text-center text-[12px] text-ink-500">Connect your wallet to list.</p>
            ) : null}
            {error ? (
              <p className="text-center text-[12px] font-semibold text-rose-400">{error}</p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
