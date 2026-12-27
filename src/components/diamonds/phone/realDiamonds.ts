"use client";

// Diamonds, for real: what is up for sale on Solana, the reader's own, and buying,
// listing and taking down through the desktop's own engine (DiamondAccountProvider,
// useDiamondSettlement).

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { useDiamondAccount } from "@/components/diamonds/DiamondAccountProvider";
import { whyNot } from "@/components/pools/phone/engine";
import { once } from "@/components/pools/phone/oneAtATime";
import { useAnswer } from "@/components/pools/phone/useAnswer";
import { useOwners } from "@/components/pools/phone/useOwners";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { useWalletMoved } from "@/components/token/phone/walletMoved";
import { isDiamondsOnchain, isDiamondsReadConfigured } from "@/lib/diamonds/onchain/config";
import { collectDiamonds, getAssetsByOwner } from "@/lib/diamonds/onchain/dasClient";
import { waitForDasDelegate } from "@/lib/diamonds/onchain/listFlow";
import { fetchListingsBySeller } from "@/lib/diamonds/onchain/listings";
import { isDiamondsSettlementConfigured } from "@/lib/diamonds/onchain/settlement";
import { useDiamondSettlement } from "@/lib/diamonds/onchain/useDiamondSettlement";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { getConnection } from "@/lib/solanaConfig";
import { toast } from "@/lib/ui/toast";
import type { Listed, MarketDesk, MarketStart } from "./desk";
import type { Diamond } from "./types";

const HELD_MS = 30_000;
/** How long the reader's own last word on a price stands over what is read. */
const SAID_MS = 60_000;
/** When to look for a diamond that has just been won: the index is a few seconds late. */
const LOOK_MS = [0, 4_000, 8_000, 16_000];

interface Held {
  id: string;
  tier: DiamondTier;
  serial: number;
  /** What it is for sale at; null while it is not. */
  lamports: bigint | null;
}

async function readHeld(address: string): Promise<Held[]> {
  const [held, listings] = await Promise.all([collectDiamonds((page) => getAssetsByOwner(address, page)), fetchListingsBySeller(getConnection(), new PublicKey(address))]);
  const asks = new Map(listings.map((one) => [one.assetId.toBase58(), one.priceLamports]));
  return held.map(({ assetId, tier, serial }) => ({ id: assetId, tier, serial, lamports: asks.get(assetId) ?? null }));
}

/** What the sale program refused with. By name, out of its own log: other programs in the
 *  same transaction use the same numbers. */
const refusal = (e: unknown): string | undefined => /Error Code: (\w+)/.exec((e as Error | null)?.message ?? "")?.[1];

function why(e: unknown): string {
  switch (refusal(e)) {
    case "Paused":
      return "It's paused right now.";
    case "PriceExceedsMax":
      return "It's for sale at another price now.";
    case "AccountNotInitialized":
    case "WrongSeller":
      return "It's no longer for sale.";
  }
  return whyNot(e);
}

type Diamonds = Pick<MarketDesk, "forSale" | "mine" | "sells" | "buy" | "sell" | "takeDown"> & {
  /** The Vault has just sent one. */
  won: () => void;
};

export function useRealDiamonds(start: MarketStart): Diamonds {
  const router = useRouter();
  const account = useDiamondAccount();
  const { listDiamond, cancelListing } = useDiamondSettlement();
  const solUsd = useNativeUsd("solana").price;
  const { address, known } = useOwners().solana;
  const read = useMemo(() => (address && isDiamondsReadConfigured() ? () => readHeld(address) : null), [address]);
  const held = useAnswer(address ?? "", read, HELD_MS);
  useWalletMoved(held.again);

  // Bought here, until the index has them.
  const [got, setGot] = useState<readonly Held[]>([]);
  const [said, setSaid] = useState<Record<string, { lamports: bigint | null; at: number }>>({});
  useEffect(() => {
    const there = held.data;
    if (there) setGot((was) => was.filter((one) => !there.some((other) => other.id === one.id)));
  }, [held.data]);

  const { isOwned } = account;
  const dollars = useCallback((sol: number) => (solUsd === null ? null : sol * solUsd), [solUsd]);
  const rows = useMemo<Diamond[]>(
    () =>
      start.forSale
        .filter(({ bundle }) => !isOwned(bundle.id, bundle.seller.wallet))
        .map(({ bundle, seller }) => ({ id: bundle.id, tier: bundle.tier, serial: bundle.serial, listed: true, usd: dollars(bundle.priceSol), seller, real: { bundle } })),
    [start.forSale, isOwned, dollars]
  );
  const forSale: Listed<Diamond> = { rows, waiting: false, failed: start.failed, again: () => router.refresh() };
  const mine: Listed<Diamond> = {
    rows: [...got, ...(held.data ?? [])].map(({ id, tier, serial, lamports }) => {
      const word = said[id];
      const asks = word && Date.now() - word.at < SAID_MS ? word.lamports : lamports;
      return { id, tier, serial, listed: asks !== null, usd: asks === null ? null : dollars(Number(asks) / LAMPORTS_PER_SOL), seller: null, real: { bundle: null } };
    }),
    waiting: held.data === null && !held.failed && (read !== null || !known),
    failed: held.data === null && held.failed,
    again: held.again,
  };

  /** The market as it is now, for everybody: the server keeps it for half a minute. */
  const reread = () => {
    void fetch("/api/diamonds/market/revalidate", { method: "POST" })
      .catch(() => {
        // Not told: it reads again by itself within the half minute.
      })
      .then(() => router.refresh());
  };
  const say = (id: string, lamports: bigint | null) => setSaid((was) => ({ ...was, [id]: { lamports, at: Date.now() } }));

  return {
    forSale,
    mine,
    sells: () => isDiamondsOnchain() && isDiamondsSettlementConfigured(),
    buy: (one) =>
      once(`diamond ${one.id}`, async () => {
        const bundle = one.real?.bundle;
        // No room kept for a network fee is the desktop's play money, which moves nothing.
        if (!bundle || account.spendFor(bundle).feeBufferSol === 0) {
          reread();
          toast("Nothing was bought. Try again in a moment.");
          return false;
        }
        try {
          await account.buy(bundle);
        } catch (e) {
          reread();
          toast(`Nothing was bought. ${why(e)}`);
          return false;
        }
        setGot((was) => [{ id: one.id, tier: one.tier, serial: one.serial, lamports: null }, ...was]);
        reread();
        toast(`${TIERS[one.tier].label} is yours`);
        return true;
      }),
    sell: (one, usd) =>
      once(`diamond ${one.id}`, async () => {
        if (solUsd === null) return false; // The keypad waits for the rate.
        const lamports = BigInt(Math.round((usd / solUsd) * LAMPORTS_PER_SOL));
        const assetId = new PublicKey(one.id);
        try {
          await listDiamond({ assetId, priceLamports: lamports });
        } catch (e) {
          toast(`It wasn't put up for sale. ${why(e)}`);
          return false;
        }
        say(one.id, lamports);
        toast(`For sale at ${usdFull(usd)}`);
        void waitForDasDelegate(assetId).then(reread);
        return true;
      }),
    takeDown: (one) =>
      once(`diamond ${one.id}`, async () => {
        try {
          await cancelListing({ assetId: new PublicKey(one.id) });
        } catch (e) {
          if (refusal(e) !== "AccountNotInitialized") {
            toast(`It's still for sale. ${why(e)}`);
            return false;
          }
          // The listing is gone: bought, or taken down somewhere else.
          held.again();
          reread();
          toast("It's not for sale any more.");
          return true;
        }
        say(one.id, null);
        reread();
        toast("Taken down");
        return true;
      }),
    won: () => LOOK_MS.forEach((ms) => window.setTimeout(held.again, ms)),
  };
}
