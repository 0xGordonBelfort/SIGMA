"use client";

// What page three's drawers hold.
//
// Every one is drawn for the phone (founder, 2026-12-25, of the desktop's
// panels standing in a phone's drawer: "I feel as tho we can make it look more
// like the new mobile designs"). What they read from the chain, who may press
// what, and what a press signs are the desktop dashboard's own engines, in one
// place for both (components/dashboard).
//
// Loaded on its own: this is where the chain libraries come in.

import Link from "next/link";
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { campaignSummary, findAllocations } from "@/components/dashboard/ManagedListsSection";
import type { PreLaunchSummary } from "@/components/dashboard/PreLaunchCampaignSection";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { useHandedOver } from "@/lib/feeSharing/useHandedOver";
import { FEE_TIERS, feeLabel, splitCutsForTier, tierTradeFeeLabel, type FeeTier } from "@/lib/launchpad/fees";
import { fetchDexPoolState } from "@/lib/solana/dexPoolState";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { isSigmaConfigured } from "@/lib/solana/programs";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { getConnection } from "@/lib/solanaConfig";
import { cn } from "@/lib/utils";
import { BigRedBody } from "./BigRed";
import { ContractsBody } from "./Contracts";
import type { Control } from "./ControlsPage";
import { GoldBody } from "./GoldHour";
import { GrantBody } from "./Grant";
import type { Back } from "./DrawerParts";
import { PreLaunchBody } from "./PreLaunch";
import { feedsBigRed, splitOf } from "./launch";
import { useTier } from "./tier";
import s from "./rewards.module.css";

/** Allocations the chain holds that nobody has started a campaign on: a launch
 *  whose create minted one and whose registration never landed. */
export async function unstarted(launches: readonly CreatorLaunchVM[]): Promise<Record<string, PreLaunchSummary>> {
  if (!isSigmaConfigured()) return {};
  const mints = launches.flatMap((l) => {
    if (l.chain !== "solana" || l.preLaunch) return [];
    try {
      return [new PublicKey(l.mint)];
    } catch {
      return [];
    }
  });
  return mints.length > 0 ? findAllocations(mints) : {};
}

/** A graduated Solana coin's pool, as the chain has it. */
export interface PoolNow {
  tier: FeeTier;
  /** What is in it, both sides, in SOL. Null for a pool kept in another coin. */
  sol: number | null;
  lpSupply: bigint;
}

export async function readPool(mint: string): Promise<PoolNow | null> {
  if (!isDexConfigured()) return null;
  const now = await fetchDexPoolState(getConnection(), new PublicKey(mint));
  if (!now?.pool.graduated) return null;
  return {
    tier: now.largeTier ? FEE_TIERS.dex_large : FEE_TIERS.dex_standard,
    sol: now.isQuotePool ? null : (2 * Number(now.pool.solReserves)) / 1e9,
    lpSupply: now.pool.lpSupply,
  };
}

/** The pool as the page knows it: what is in it in dollars, and the chain's own
 *  reading where there is one. */
interface PoolOnPage {
  usd: number | null;
  read: PoolNow | null;
}

interface BodyProps {
  launch: CreatorLaunchVM;
  /** The Demo switch's launches: nothing on chain to read, nothing to sign. */
  demo: boolean;
}

function Fact({ name, value, dot }: { name: string; value: string; dot?: string }) {
  return (
    <div className={s.fact}>
      <span>
        {dot ? <i className={cn(s.dot, dot)} aria-hidden="true" /> : null}
        {name}
      </span>
      <b>{value}</b>
    </div>
  );
}

/** The part of the pool that is the reader's own; null while it is not known. */
function useMine(launch: CreatorLaunchVM, { usd, read }: PoolOnPage): number | null {
  const { fetchLpBalance, walletAddress } = useSigmaDex();
  const [held, setHeld] = useState<bigint | null>(null);
  const asks = read !== null && walletAddress ? launch.mint : null;
  useEffect(() => {
    setHeld(null);
    if (asks === null) return;
    let alive = true;
    void fetchLpBalance(new PublicKey(asks)).then(
      (n) => {
        if (alive) setHeld(n);
      },
      () => {
        // Left unknown.
      }
    );
    return () => {
      alive = false;
    };
  }, [asks, fetchLpBalance]);
  if (read === null) return launch.pool?.myLpUsd ?? null;
  if (held === null || usd === null) return null;
  return read.lpSupply > 0n ? (Number(held) / Number(read.lpSupply)) * usd : 0;
}

function PoolBody({ launch, demo, pool }: BodyProps & { pool: PoolOnPage }) {
  const { tier, known } = useTier(launch, demo);
  const mine = useMine(launch, pool);
  if (launch.phase !== "graduated") {
    const pct = launch.graduationPct;
    return (
      <>
        <div className={s.curve} role="img" aria-label={pct === null ? "Bonded" : `${Math.round(pct)}% bonded`}>
          <span style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
        </div>
        <div className={s.facts}>
          <Fact name="Bonded" value={pct === null ? "—" : `${Math.round(pct)}%`} />
          <Fact name="Trades on" value="Bonding curve" />
          <Fact name="Trade fee" value={tierTradeFeeLabel(tier)} />
          <Fact name="Pool opens" value="At graduation" />
        </div>
      </>
    );
  }
  // Robinhood Chain has one rate at every size.
  const size = launch.chain === "robinhood" ? "Standard" : !known ? "—" : tier.id === FEE_TIERS.dex_large.id ? "Large" : "Standard";
  return (
    <>
      <div className={s.facts}>
        <Fact name="In the pool" value={usdCompact(pool.usd)} />
        <Fact name="Fee tier" value={size} />
        <Fact name="Trade fee" value={known ? tierTradeFeeLabel(tier) : "—"} />
        <Fact name="Launch liquidity" value="Locked" />
        <Fact name="Your liquidity" value={mine === null ? "—" : mine > 0 ? usdFull(mine) : "None"} />
      </div>
      {launch.chain === "solana" ? (
        <Link href={`/launchpad?liquidityPool=${encodeURIComponent(launch.mint)}`} className={s.go}>
          Add or withdraw
        </Link>
      ) : null}
    </>
  );
}

function SplitBody({ launch, demo }: BodyProps) {
  const { tier, known } = useTier(launch, demo);
  // Until it graduates every coin pays the curve's one rate; after that it is
  // the pool's, which has to be read.
  const rate = (bps: number) => (known || launch.phase !== "graduated" ? feeLabel(bps) : "—");
  const handedOver = useHandedOver(launch.chain === "solana" && !demo ? launch.mint : null);
  const cuts = splitCutsForTier(tier, splitOf(launch));
  // Handed to a fee sharing list, the whole of it goes there for good.
  const parts = handedOver
    ? [{ key: "you", name: "Fee sharing list", bps: tier.split.creator, color: s.creator }]
    : [
        { key: "you", name: feedsBigRed(launch) ? "You, into Big Red" : "You", bps: cuts.dev, color: s.creator },
        { key: "team", name: "Team wallet", bps: cuts.team, color: s.referral },
        { key: "holders", name: "Holders", bps: cuts.holders, color: s.holders },
      ];
  return (
    <>
      <div className={s.splitBar} aria-hidden="true">
        {parts
          .filter((p) => p.bps > 0)
          .map((p) => (
            <span key={p.key} className={p.color} style={{ flexGrow: p.bps }} />
          ))}
      </div>
      <div className={s.facts}>
        {parts.map((p) => (
          <Fact key={p.key} name={p.name} value={rate(p.bps)} dot={p.color} />
        ))}
        <Fact name="Liquidity" value={rate(tier.split.lp)} />
        <Fact name="Sigma" value={rate(tier.split.house)} />
        <Fact name="A trade pays" value={rate(tier.totalBps)} />
      </div>
    </>
  );
}

export function ControlBody({
  control,
  launch,
  demo,
  found,
  pool,
  back,
}: BodyProps & {
  control: Control;
  /** This launch's allocation, where it has one with no campaign yet. */
  found: PreLaunchSummary | null;
  pool: PoolOnPage;
  /** What the drawer's close asks first. */
  back: Back;
}) {
  const list = campaignSummary(launch) ?? found;
  switch (control) {
    case "pool":
      return <PoolBody launch={launch} demo={demo} pool={pool} />;
    case "split":
      return <SplitBody launch={launch} demo={demo} />;
    case "contracts":
      return <ContractsBody launch={launch} demo={demo} listed={list !== null} />;
    case "bigRed":
      return <BigRedBody launch={launch} demo={demo} setAsideBps={list?.allocationBps ?? 0} />;
    case "gold":
      return <GoldBody launch={launch} demo={demo} />;
    case "grant":
      return <GrantBody launch={launch} demo={demo} />;
    case "list":
      return list ? <PreLaunchBody launch={launch} summary={list} demo={demo} back={back} /> : null;
  }
}
