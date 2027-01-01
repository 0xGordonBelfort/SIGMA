"use client";

// Collections, for real: what is being minted on each network, the reader's own pieces,
// and minting through the desktop's own two engines (nftCoreClient, useEvmNftCollection).

import { useMemo } from "react";
import { once } from "@/components/pools/phone/oneAtATime";
import { useAnswer } from "@/components/pools/phone/useAnswer";
import { useRead } from "@/components/token/phone/useRead";
import type { CollectionVM } from "@/lib/collections/types";
import { useEvmNftCollection } from "@/lib/evm/nft/useEvmNftCollection";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { deriveCollectionArt, deriveItemArt } from "@/lib/marketplace/art";
import type { CollectibleVM } from "@/lib/portfolio/types";
import { quoteBuyMint } from "@/lib/solana/nftCoreClient";
import { toast } from "@/lib/ui/toast";
import { evmChainForMintChain } from "@/lib/wallets/evmChains";
import { isListed, type CollectionDesk, type Listed, type MarketDesk } from "./desk";
import { mintOnEvm, mintOnSolana, whyNotMinted, whyShut } from "./realMint";
import type { Category, Collection, Face, Piece } from "./types";
import { useCash } from "./useCash";

const LIST_MS = 60_000;
const QUOTE_MS = 45_000;
const CONTRACT_MS = 30_000;
const NEWEST = 9;
/** Sigma's cut of a mint, on every network. */
export const MINT_FEE = 0.01;

const CHAIN = { SOLANA: "solana", ETHEREUM: "ethereum", ROBINHOOD: "robinhood" } as const;
const evmIdOf = (chain: Collection["chain"]) => evmChainForMintChain(chain === "ethereum" ? "ETHEREUM" : "ROBINHOOD").id;

/** The picture of one that has none, always the same for the same one. */
export function faceOf(key: string): Face {
  return { ...deriveCollectionArt(key), ...deriveItemArt(key, 0).fig, kind: "cap", eyes: "dots" };
}

export type CollectionRow = CollectionVM & { category?: Category };

/** One the server has, as its page and the lists show it. One that is on no network yet is
 *  priced in Solana's coin, as its row is. */
export function collectionOf(vm: CollectionRow, solUsd: number | null, mine: readonly Piece[]): Collection {
  const network = vm.chain ? CHAIN[vm.chain] : null;
  const onSolana = network === "solana";
  const clock = vm.clockIso ? Date.parse(vm.clockIso) : null;
  const inSol = (network ?? "solana") === "solana" && vm.currency === "SOL" && solUsd !== null ? vm.mintPrice * solUsd : null;
  return {
    slug: vm.slug,
    name: vm.name,
    symbol: vm.symbol,
    verified: vm.verified,
    by: { username: vm.creator.username, avatarUrl: vm.creator.avatarUrl, badges: vm.creator.badges },
    chain: network ?? "solana",
    category: vm.category ?? "Art",
    face: faceOf(vm.slug),
    imageUrl: vm.avatarUrl,
    about: vm.description ?? "",
    mintUsd: vm.mintPriceUsd ?? inSol,
    minted: vm.minted,
    supply: vm.supply,
    royaltyPct: (vm.royaltyBps ?? 0) / 100,
    // Its window has closed when it is over with some left.
    closes: vm.status === "LIVE" ? clock : vm.status === "SOLD_OUT" && vm.minted < vm.supply ? 0 : null,
    opens: vm.status === "UPCOMING" ? clock : null,
    mine,
    real: vm.demo
      ? undefined
      : {
          id: vm.id,
          contract: vm.contractAddress ?? null,
          mintable: onSolana ? vm.publicMint === true && !vm.viewerIsCreator : !!vm.contractAddress,
          network,
          there: vm.onChain === true,
          owned: vm.viewerIsCreator ? vm : null,
        },
  };
}

const NONE: readonly Piece[] = [];

/** The reader's own pieces, by the collection each is of. */
function useOwnPieces(on: boolean): { own: ReadonlyMap<string, readonly Piece[]>; again: () => void } {
  const held = useRead<{ collectibles: CollectibleVM[] }>(on ? "/api/portfolio/collectibles?only=nfts" : null);
  const own = useMemo(() => {
    const own = new Map<string, Piece[]>();
    for (const one of held.data?.collectibles ?? []) {
      if (one.kind !== "nft" || !one.slug) continue;
      const pieces = own.get(one.slug) ?? [];
      pieces.push({ id: one.id, n: one.itemIndex == null ? null : one.itemIndex + 1, imageUrl: one.imageUrl });
      own.set(one.slug, pieces);
    }
    return own;
  }, [held.data]);
  return { own, again: held.reload };
}

/** `after` hears how many were bought, none included: what is left has changed either way. */
function useMint(after: (count: number) => void): MarketDesk["mint"] {
  const { mint: evmMint } = useEvmNftCollection();
  return (one, many, next) =>
    once(`mint ${one.slug}`, async () => {
      const { real, name } = one;
      if (!real) return null;
      let count = 0;
      let n: number | null = null;
      try {
        if (one.chain === "solana") {
          for (; count < many && next(count + 1); count += 1) n = await mintOnSolana(real.id, name);
        } else {
          ({ count, n } = await mintOnEvm(evmMint, { collectionId: real.id, chainId: evmIdOf(one.chain), contract: real.contract as `0x${string}`, quantity: many }));
        }
      } catch (e) {
        toast(`${count === 0 ? "Nothing was bought" : `${count} of ${many} were bought`}. ${whyNotMinted(e)}`);
      }
      after(count);
      return count === 0 ? null : { count, n };
    });
}

export function useRealCollections(on: boolean): { collections: Listed<Collection>; mint: MarketDesk["mint"] } {
  const solUsd = useNativeUsd("solana").price;
  const list = useRead<{ collections: CollectionRow[] }>(on ? "/api/collections?kinds=1&take=200" : null, LIST_MS);
  const { own, again } = useOwnPieces(on);
  const rows = useMemo(() => (list.data?.collections ?? []).filter(isListed).map((vm) => collectionOf(vm, solUsd, own.get(vm.slug) ?? NONE)), [list.data, own, solUsd]);
  const mint = useMint((count) => {
    list.reload();
    if (count > 0) again();
  });
  return { collections: { rows, waiting: list.loading, failed: list.failed, again: list.reload }, mint };
}

/** One of them by itself, from the row the server sent with its page. `changed`: it is to be
 *  read again. */
export function useRealCollection(vm: CollectionRow, changed: () => void): { one: Collection; desk: CollectionDesk } {
  const solUsd = useNativeUsd("solana").price;
  const { own, again } = useOwnPieces(true);
  const one = useMemo(() => collectionOf(vm, solUsd, own.get(vm.slug) ?? NONE), [vm, solUsd, own]);
  const cash = useCash(one.chain);
  const mint = useMint((count) => {
    changed();
    if (count > 0) again();
  });
  return { one, desk: { money: () => cash, mint } };
}

/** A collection as its own page shows it. */
export interface Drop {
  minted: number;
  /** What one costs and Sigma's cut, as they would be charged now. Null until known. */
  price: { usd: number; feeUsd: number } | null;
  /** What the network takes for each one after the first, beyond what is kept back for
   *  its fee (useCash.ts), in dollars. */
  extraUsd: number;
  /** Why it can't be minted, for the slide to say. */
  shut: string | null;
  /** A sample's. A real one's are read as they are scrolled to (collections/phone/PieceGrid). */
  newest: readonly Piece[];
  again: () => void;
}

/** What the server would charge on Solana now, or why it would not. */
async function quoteOf(id: string): Promise<{ usd: number; feeUsd: number; shut: null } | { shut: string }> {
  try {
    const { priceMicroUsd, feeMicroUsd } = await quoteBuyMint(id);
    return { usd: Number(priceMicroUsd) / 1e6, feeUsd: Number(feeMicroUsd) / 1e6, shut: null };
  } catch (e) {
    const shut = whyShut(e);
    if (shut === null) throw e;
    return { shut };
  }
}

/** The same in each network's own coin. On Solana a piece is an account of its own: the
 *  deposit that keeps it, and the asset program's fee. On Ethereum it is some 25,000 more
 *  gas. On Robinhood that is lost in what is kept back. */
const ONE_MORE = { solana: 0.004, ethereum: 0.0001, robinhood: 0 } as const;

/** `asked`: a drawer to buy it in is open, or its button buys at once. */
export function useDrop(one: Collection, asked: boolean): Drop {
  const sol = useNativeUsd("solana").price;
  const eth = useNativeUsd("robinhood").price;
  const { readMintState } = useEvmNftCollection();
  const { chain, real } = one;
  const id = real?.id ?? null;
  const contract = real?.contract ?? null;
  const readQuote = useMemo(() => (id && chain === "solana" && asked ? () => quoteOf(id) : null), [id, chain, asked]);
  const quote = useAnswer(`quote ${id}`, readQuote, QUOTE_MS);
  const readContract = useMemo(() => (contract && chain !== "solana" ? () => readMintState(evmIdOf(chain), contract as `0x${string}`) : null), [contract, chain, readMintState]);
  const state = useAnswer(`contract ${contract}`, readContract, CONTRACT_MS);

  if (!real) {
    const usd = one.mintUsd ?? 0;
    return {
      minted: one.minted,
      price: { usd, feeUsd: usd * MINT_FEE },
      extraUsd: 0,
      shut: null,
      newest: Array.from({ length: Math.min(NEWEST, one.minted) }, (_, i) => ({ id: String(one.minted - i), n: one.minted - i, imageUrl: null })),
      again: () => {},
    };
  }
  const again = () => {
    quote.again();
    state.again();
  };
  const extraUsd = ONE_MORE[chain] * ((chain === "solana" ? sol : eth) ?? 0);
  if (chain === "solana") {
    const now = quote.data;
    return { minted: one.minted, price: now && now.shut === null ? { usd: now.usd, feeUsd: now.feeUsd } : null, extraUsd, shut: now?.shut ?? null, newest: NONE, again };
  }
  // The contract's own price, which was set in its coin when it was made.
  const now = state.data;
  const usd = now && eth !== null ? (Number(now.mintPriceWei) / 1e18) * eth : null;
  const minted = now ? Number(now.totalMinted) : one.minted;
  return {
    minted,
    price: usd === null ? null : { usd, feeUsd: usd * MINT_FEE },
    extraUsd,
    shut: !now ? null : now.totalMinted >= now.maxSupply ? "Sold out" : now.mintingOpen ? null : "The mint isn't open",
    newest: NONE,
    again,
  };
}
