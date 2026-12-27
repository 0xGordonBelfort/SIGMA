"use client";

// The marketplace on its samples. On a practice run and in the preview every button acts
// on them alone, in memory; anywhere else the slide says what they are and nothing moves,
// as a sample pool's does (pools/phone/sampleEngine.ts).

import { useMemo, useRef, useState } from "react";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { toast } from "@/lib/ui/toast";
import { VAULT_COST_BY_TIER, type VaultCostTier } from "@/lib/diamonds/vault";
import type { Listed, MarketDesk } from "./desk";
import { MINT_FEE } from "./realCollections";
import { person, pieceOf, sampleAuctions, sampleCollections, sampleDiamonds, sampleFinds, sampleMine } from "./samples";
import type { Diamond, Find, Outcome } from "./types";

/** While the rate is not here yet. */
const SOL_USD = 60;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const nothing = () => {};
const listed = <T>(rows: readonly T[]): Listed<T> => ({ rows, waiting: false, failed: false, again: nothing });
const ENDS: Record<string, Outcome> = { gold: "gold", blue: "blue", green: "green", nothing: "nothing" };
const PLANS: Record<string, VaultCostTier> = { maxx: "MAXX_AI", matrix: "MATRIX", delta: "DELTA" };

/** `params`: what the preview's address asks for. */
export function useSampleDesk(now: number, params: { greens?: string | null; finds?: string | null; plan?: string | null }, moves: boolean): MarketDesk {
  const rate = useNativeUsd("solana").price ?? SOL_USD;
  // The page keeps the figures it opened with: a sample does not follow the market.
  const [solUsd, setSolUsd] = useState<number | null>(null);
  if (solUsd === null && rate !== SOL_USD) setSolUsd(rate);
  const sol = solUsd ?? rate;
  const [start] = useState(now);
  const [bought, setBought] = useState<readonly string[]>([]);
  const [mine, setMine] = useState<readonly Diamond[] | null>(null);
  const [cashUsd, setCash] = useState(4812.4);
  const [greens, setGreens] = useState(params.greens ? Number(params.greens) : 12_480);
  const [minted, setMinted] = useState<Record<string, number[]>>({});
  const [bids, setBids] = useState<Record<string, number>>({});
  const [found, setFound] = useState<readonly Find[]>([]);
  const scans = useRef(0);
  const scanCost = VAULT_COST_BY_TIER[PLANS[params.plan ?? ""] ?? "FREE"];
  const all = useMemo(() => sampleDiamonds(sol), [sol]);
  const own = useMemo(() => mine ?? sampleMine(sol), [mine, sol]);
  const collections = useMemo(
    () => sampleCollections(start).map((one) => ({ ...one, minted: one.minted + (minted[one.slug]?.length ?? 0), mine: [...(minted[one.slug] ?? []).map(pieceOf), ...one.mine] })),
    [start, minted]
  );
  const auctions = useMemo(
    () =>
      sampleAuctions(start, sol).map((one) => {
        const amount = bids[one.id];
        return amount === undefined ? one : { ...one, count: one.count + 1, top: amount, yours: true, bids: [{ id: "you", by: { ...person("max"), username: "you" }, amount, at: start }, ...one.bids] };
      }),
    [start, sol, bids]
  );
  const act = async (still: string, what: () => string) => {
    if (moves) await wait(900);
    toast(moves ? what() : still);
    return true;
  };
  const money = { cashUsd, gate: null, deposit: () => openFundingSheet() };
  return {
    forSale: listed(useMemo(() => all.filter((one) => !bought.includes(one.id)), [all, bought])),
    mine: listed(own),
    collections: listed(collections),
    auctions: listed(auctions),
    finds: listed(useMemo(() => [...found, ...sampleFinds(start)], [found, start])),
    money: () => money,
    sells: () => true,
    pretends: moves,
    scanCost,
    greens,
    buy: async (one) => {
      if (!moves) return { count: 1, n: one.serial, sample: true };
      await wait(900);
      setBought((was) => [...was, one.id]);
      setMine([{ ...one, listed: false, usd: null, seller: null }, ...own]);
      setCash((was) => was - (one.usd ?? 0));
      return { count: 1, n: one.serial, sample: false };
    },
    mint: async (one, count, next) => {
      if (!moves) return { count, n: null, sample: true };
      const solana = one.chain === "solana";
      let got = 0;
      if (solana) for (; got < count && next(got + 1); got += 1) await wait(Math.max(160, 1200 / count));
      else await wait(900).then(() => (got = count));
      if (got === 0) return null;
      const last = one.minted + got;
      setMinted((was) => ({ ...was, [one.slug]: [...Array.from({ length: got }, (_, i) => last - i), ...(was[one.slug] ?? [])] }));
      setCash((was) => was - got * (one.mintUsd ?? 0) * (solana ? 1 + MINT_FEE : 1));
      return { count: got, n: last, sample: false };
    },
    sell: (one, usd) =>
      act("This is a demo diamond. Nothing was put up for sale.", () => {
        setMine(own.map((was) => (was.id === one.id ? { ...was, listed: true, usd } : was)));
        return `For sale at ${usdFull(usd)}`;
      }),
    takeDown: (one) =>
      act("This is a demo diamond. Nothing was taken down.", () => {
        setMine(own.map((was) => (was.id === one.id ? { ...was, listed: false, usd: null } : was)));
        return "Taken down";
      }),
    bid: (one, amount) =>
      act("This is a demo auction. No bid was placed.", () => {
        setBids((was) => ({ ...was, [one.id]: amount }));
        return "You have the highest bid";
      }),
    claim: async () => true,
    scan: async () => {
      setGreens((was) => was - scanCost);
      const asked = params.finds?.split(",") ?? ["gold", "nothing", "blue", "green"];
      const end = ENDS[asked[scans.current % asked.length]] ?? "nothing";
      scans.current += 1;
      setFound((was) => (end === "nothing" ? was : [{ id: `you-${was.length}`, by: { ...person("max"), username: "you" }, tier: end, at: Date.now() }, ...was]));
      return { found: end };
    },
  };
}
