"use client";

// My Listings — the connected wallet's open marketplace listings, with the
// ability to cancel each (cancel_listing closes the Listing PDA + refunds the
// rent). Reads the seller's Listing PDAs straight from chain
// (fetchListingsBySeller) + pulls tier/serial from DAS. Renders nothing when the
// wallet has no listings. Shown on the marketplace when DIAMONDS_ONCHAIN is on.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import { Gem, Loader2 } from "lucide-react";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import { fetchListingsBySeller } from "@/lib/diamonds/onchain/listings";
import { getAssetBatch, dasAssetToDiamond } from "@/lib/diamonds/onchain/dasClient";
import { useDiamondSettlement } from "@/lib/diamonds/onchain/useDiamondSettlement";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

const RPC = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com";

type Row = { assetId: string; tier: DiamondTier; serial: number; priceSol: number };

function walletAddress(): string | null {
  if (typeof globalThis === "undefined") return null;
  return (globalThis as { __sigmaWalletSigner__?: { address?: string } | null })
    .__sigmaWalletSigner__?.address ?? null;
}

export function MyListings({
  reloadKey = 0,
  onChanged,
}: {
  /** Bumped by the parent after a list / buy elsewhere on the page → reload. */
  reloadKey?: number;
  /** A cancel landed here — the parent refreshes the grid (and its cache). */
  onChanged?: () => void;
} = {}) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: mlSolUsd } = useSolUsd();
  const { cancelListing } = useDiamondSettlement();
  const conn = useMemo(() => new Connection(RPC, "confirmed"), []);
  const address = walletAddress();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Tracked separately from `error` (which also carries cancel failures) so an
  // empty `rows` can be told apart from a load that never produced one.
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setLoadFailed(false);
    if (!address) {
      setRows([]);
      return;
    }
    setRows(null);
    try {
      const listings = await fetchListingsBySeller(conn, new PublicKey(address));
      if (listings.length === 0) {
        setRows([]);
        return;
      }
      const assets = await getAssetBatch(listings.map((l) => l.assetId.toBase58()));
      const byId = new Map(assets.filter((a) => a !== null).map((a) => [a!.id, a!]));
      const out: Row[] = [];
      for (const l of listings) {
        const asset = byId.get(l.assetId.toBase58());
        const nft = asset ? dasAssetToDiamond(asset) : null;
        if (nft) {
          out.push({
            assetId: l.assetId.toBase58(),
            tier: nft.tier,
            serial: nft.serial,
            priceSol: Number(l.priceLamports) / 1e9,
          });
        }
      }
      setRows(out);
    } catch (e) {
      setRows([]);
      setLoadFailed(true);
      setError(e instanceof Error ? e.message : "Couldn’t load your listings.");
    }
  }, [conn, address]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const onCancel = async (assetId: string) => {
    setCancelling(assetId);
    setError(null);
    try {
      await cancelListing({ assetId: new PublicKey(assetId) });
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cancel failed. Please try again.");
    } finally {
      setCancelling(null);
    }
  };

  // Nothing to show: no wallet / no listings — keep the marketplace clean.
  // A failed load must NOT take this branch: vanishing silently is
  // indistinguishable from having none, and this section is the only place to
  // cancel a listing (which closes the Listing PDA and refunds the rent).
  if (rows !== null && rows.length === 0 && !loadFailed) return null;

  return (
    <section className="mb-6 rounded-2xl border border-ink-700 bg-ink-900/40 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[14px] font-extrabold text-white">My listings</h3>
        <span className="text-[12px] font-semibold text-ink-400">
          {rows === null || loadFailed ? "" : `${rows.length} active`}
        </span>
      </div>

      {rows === null ? (
        <div className="flex h-16 items-center justify-center gap-2 text-[13px] text-ink-400">
          <Loader2 size={16} className="animate-spin" /> Loading your listings…
        </div>
      ) : loadFailed ? (
        <div className="flex flex-col items-center justify-center gap-2 py-3 text-center">
          <p className="text-[12px] font-semibold text-rose-400">
            {error ?? "Couldn’t load your listings."}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-ink-700 px-3 text-[12px] font-bold text-ink-100 ring-1 ring-inset ring-white/5 transition hover:bg-ink-600"
          >
            Retry
          </button>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => {
            const tm = TIERS[r.tier];
            const busy = cancelling === r.assetId;
            return (
              <li
                key={r.assetId}
                className="flex items-center justify-between gap-3 rounded-xl bg-ink-800/70 px-3.5 py-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span style={{ color: `rgb(${tm.rgb})` }}>
                    <Gem size={20} fill="currentColor" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-white">
                      {tm.label}{" "}
                      <span className="font-semibold tabular-nums text-ink-400">
                        {serialTag(r.serial)}
                      </span>
                    </div>
                    <div className="text-[12px] font-semibold tabular-nums text-ink-300">
                      {mlSolUsd != null
                        ? `$${(r.priceSol * mlSolUsd).toFixed(2)}`
                        : "—"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onCancel(r.assetId)}
                  disabled={busy}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-ink-700 px-3 text-[12px] font-bold text-ink-100 ring-1 ring-inset ring-white/5 transition hover:bg-ink-600 disabled:cursor-wait disabled:opacity-60"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : null}
                  {busy ? "Cancelling…" : "Cancel"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && !loadFailed ? (
        <p className="mt-2 text-[12px] font-semibold text-rose-400">{error}</p>
      ) : null}
    </section>
  );
}
