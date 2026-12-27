"use client";

// The marketplace on its samples: what is for sale, what the reader has, and every
// button acting on them alone.

import { useMemo, useRef, useState } from "react";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { toast } from "@/lib/ui/toast";
import { TIERS } from "@/lib/diamonds/tiers";
import { VAULT_COST_BY_TIER, type VaultCostTier } from "@/lib/diamonds/vault";
import { sampleAuctions, sampleCollections, sampleDiamonds, sampleFinds, sampleMine, person } from "./samples";
import type { Auction, Collection, Diamond, Find, Outcome } from "./types";

export interface MarketDesk {
  forSale: readonly Diamond[];
  mine: readonly Diamond[];
  collections: readonly Collection[];
  auctions: readonly Auction[];
  finds: readonly Find[];
  cashUsd: number;
  /** Green Diamonds: what a scan costs the reader and why, and what they have. */
  scanCost: number;
  scanTier: VaultCostTier;
  greens: number;
  buy: (one: Diamond) => Promise<boolean>;
  sell: (one: Diamond, usd: number) => Promise<boolean>;
  takeDown: (one: Diamond) => Promise<boolean>;
  mint: (one: Collection) => Promise<boolean>;
  bid: (one: Auction, amount: number) => Promise<boolean>;
  scan: () => Promise<Outcome>;
}

/** While the rate is not here yet. */
const SOL_USD = 60;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const ENDS: Record<string, Outcome> = { gold: "gold", blue: "blue", green: "green", nothing: "nothing" };
const PLANS: Record<string, VaultCostTier> = { maxx: "MAXX_AI", matrix: "MATRIX", delta: "DELTA" };

export function useSampleDesk(now: number, params: { greens: number | null; finds: string | null; plan: string | null }): MarketDesk {
  const rate = useNativeUsd("solana").price ?? SOL_USD;
  // The page keeps the figures it opened with: a sample does not follow the market.
  const [solUsd, setSolUsd] = useState<number | null>(null);
  if (solUsd === null && rate !== SOL_USD) setSolUsd(rate);
  const sol = solUsd ?? rate;
  const [start] = useState(now);
  const [bought, setBought] = useState<readonly string[]>([]);
  const [mine, setMine] = useState<readonly Diamond[] | null>(null);
  const [cashUsd, setCash] = useState(4812.4);
  const [greens, setGreens] = useState(params.greens ?? 12_480);
  const [minted, setMinted] = useState<Record<string, number[]>>({});
  const [bids, setBids] = useState<Record<string, number>>({});
  const [found, setFound] = useState<readonly Find[]>([]);
  const scans = useRef(0);
  const scanTier = PLANS[params.plan ?? ""] ?? "FREE";
  const scanCost = VAULT_COST_BY_TIER[scanTier];
  const all = useMemo(() => sampleDiamonds(sol), [sol]);
  const own = useMemo(() => mine ?? sampleMine(sol), [mine, sol]);
  const collections = useMemo(
    () => sampleCollections(start).map((one) => ({ ...one, minted: one.minted + (minted[one.slug]?.length ?? 0), mine: [...(minted[one.slug] ?? []), ...one.mine] })),
    [start, minted]
  );
  const auctions = useMemo(
    () =>
      sampleAuctions(start, sol).map((one) => {
        const mineIs = bids[one.id];
        return mineIs === undefined ? one : { ...one, count: one.count + 1, bids: [{ id: "you", by: { ...person("max"), username: "you" }, amount: mineIs, at: start }, ...one.bids] };
      }),
    [start, sol, bids]
  );
  return {
    forSale: useMemo(() => all.filter((one) => !bought.includes(one.id)), [all, bought]),
    mine: own,
    collections,
    auctions,
    finds: useMemo(() => [...found, ...sampleFinds(start)], [found, start]),
    cashUsd,
    scanCost,
    scanTier,
    greens,
    buy: async (one) => {
      await wait(900);
      setBought((was) => [...was, one.id]);
      setMine([{ ...one, id: `own-${one.id}`, usd: null, seller: null }, ...own]);
      setCash((was) => was - (one.usd ?? 0));
      toast(`${TIERS[one.tier].label} is yours`);
      return true;
    },
    sell: async (one, usd) => {
      await wait(900);
      setMine(own.map((was) => (was.id === one.id ? { ...was, usd } : was)));
      toast(`For sale at ${usdFull(usd)}`);
      return true;
    },
    takeDown: async (one) => {
      await wait(900);
      setMine(own.map((was) => (was.id === one.id ? { ...was, usd: null } : was)));
      toast("Taken down");
      return true;
    },
    mint: async (one) => {
      await wait(900);
      setMinted((was) => ({ ...was, [one.slug]: [one.minted + 1, ...(was[one.slug] ?? [])] }));
      setCash((was) => was - one.mintUsd);
      toast(`${one.name} #${String(one.minted + 1).padStart(4, "0")} is yours`);
      return true;
    },
    bid: async (one, amount) => {
      await wait(900);
      setBids((was) => ({ ...was, [one.id]: amount }));
      toast("You have the highest bid");
      return true;
    },
    scan: async () => {
      setGreens((was) => was - scanCost);
      const asked = params.finds?.split(",") ?? ["gold", "nothing", "blue", "green"];
      const end = ENDS[asked[scans.current % asked.length]] ?? "nothing";
      scans.current += 1;
      setFound((was) => (end === "nothing" ? was : [{ id: `you-${was.length}`, by: { ...person("max"), username: "you" }, tier: end, at: Date.now() }, ...was]));
      return end;
    },
  };
}
