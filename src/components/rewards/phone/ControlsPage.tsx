"use client";

// Page three: one launch, and everything its contracts can be told to do.
//
// Each control opens its own drawer (ControlDrawers.tsx). A control stands here
// only where the launch has it: a token with no holders share has no hour to
// set, one with nothing set aside has no pre-launch, and one with no grant has
// none to claim.

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlarmClock, ChartLine, Clock, Droplets, FileCode2, HandCoins, MessagesSquare, Split, Target } from "lucide-react";
import type { PreLaunchSummary } from "@/components/dashboard/PreLaunchCampaignSection";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { EmptyList, WaitingRows } from "@/components/token/phone/TabParts";
import { countCompact, usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import type { CreatorLaunchVM, DashboardData } from "@/lib/dashboard/types";
import { zeroCapGrantFromFeatures } from "@/lib/launchpad/badges";
import type { FeeTier } from "@/lib/launchpad/fees";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { cn } from "@/lib/utils";
import type { PoolNow } from "./ControlDrawers";
import { bigRedState, contractWord, goldState, isGold, listState, pageLaunch, phaseWords, poolState, rowTier, splitState, unstartedState, whichOf } from "./launch";
import { LaunchButton } from "./LaunchesPage";
import { Box, DoorRow, LaunchArt, Move } from "./parts";
import s from "./rewards.module.css";

export type Control = "bigRed" | "gold" | "pool" | "split" | "grant" | "list" | "contracts";

const load = () => import("./ControlDrawers");
const ControlBody = dynamic(() => load().then((m) => m.ControlBody), { ssr: false, loading: () => <WaitingRows rows={3} /> });

const TITLES: Record<Control, string> = {
  bigRed: "Big Red",
  gold: "Golden hour",
  pool: "Pool",
  split: "Fee split",
  grant: "Zero Capital grant",
  list: "Pre-launch",
  contracts: "Contracts",
};

const MARKS: Record<Control, ReactNode> = {
  bigRed: <Target size={20} />,
  gold: <AlarmClock size={20} />,
  pool: <Droplets size={20} />,
  split: <Split size={19} />,
  grant: <HandCoins size={20} />,
  // A plain clock (founder, 2026-12-25: "Make the pre-launch icon a clock
  // instead of that call out bull horn"); the golden hour's is an alarm clock.
  list: <Clock size={19} />,
  contracts: <FileCode2 size={19} />,
};

/** What the launch's pool charges and holds. The row has it for a sample; for a
 *  graduated Solana coin the chain is asked, and until it answers neither is
 *  known. */
interface Pool {
  tier: FeeTier | null;
  usd: number | null;
  read: PoolNow | null;
}

function usePool(l: CreatorLaunchVM | null, demo: boolean): Pool {
  const { price } = useNativeUsd(l?.chain ?? "solana");
  const [pools, setPools] = useState<Record<string, PoolNow>>({});
  const asks = l && !demo && l.chain === "solana" && l.phase === "graduated" ? l.mint : null;
  useEffect(() => {
    if (asks === null) return;
    let alive = true;
    void load()
      .then((m) => m.readPool(asks))
      .then((now) => {
        if (alive && now) setPools((was) => ({ ...was, [asks]: now }));
      })
      .catch(() => {
        // The next visit asks again.
      });
    return () => {
      alive = false;
    };
  }, [asks]);
  if (!l) return { tier: null, usd: null, read: null };
  if (asks === null) return { tier: rowTier(l), usd: l.pool?.tvlUsd ?? null, read: null };
  const read = pools[asks] ?? null;
  return { tier: read?.tier ?? null, usd: read === null || read.sol === null || price === null ? null : read.sol * price, read };
}

function controlsOf(l: CreatorLaunchVM, found: PreLaunchSummary | null, pool: Pool): { control: Control; under: string }[] {
  // A grant that is still locked can be looked at and not claimed; graduating
  // opens it whatever the price does.
  const grant = l.features.zeroCapClaimedAt ? "Claimed" : l.phase === "graduated" ? "Ready to claim" : "Not claimed yet";
  return [
    { control: "bigRed", under: bigRedState(l, pool.tier) },
    ...(isGold(l) ? [{ control: "gold" as const, under: goldState(l) }] : []),
    { control: "pool", under: poolState(l, pool.usd) },
    { control: "split", under: splitState(l, pool.tier) },
    ...(zeroCapGrantFromFeatures(l.features) !== null ? [{ control: "grant" as const, under: grant }] : []),
    ...(l.preLaunch || found ? [{ control: "list" as const, under: l.preLaunch ? listState(l.preLaunch) : unstartedState(found?.claimEnd ?? null) }] : []),
    { control: "contracts", under: l.chain === "solana" ? "Solana" : "Robinhood Chain" },
  ];
}

export function ControlsPage({ creator, mint, onPick }: { creator: DashboardData; mint: string | null; onPick: (mint: string) => void }) {
  const router = useRouter();
  const { openTokenSemi, portal } = useOpenTokenSemi();
  const { launches, demo } = creator;
  const launch = launches.find((l) => l.mint === mint) ?? launches[0] ?? null;
  const [open, setOpen] = useState<Control | null>(null);
  const [found, setFound] = useState<Record<string, PreLaunchSummary>>({});
  // The controls carry the chain libraries: brought in before the first tap.
  // They also find what was set aside for a pre-launch nobody has started.
  useEffect(() => {
    let alive = true;
    void load()
      .then((m) => (demo ? {} : m.unstarted(launches)))
      .then((f) => {
        if (alive) setFound(f);
      })
      .catch(() => {
        // The next visit asks again.
      });
    return () => {
      alive = false;
    };
  }, [demo, launches]);
  const pool = usePool(launch, demo);
  // A search open over a drawer is what closing closes first.
  const back = useRef<(() => boolean) | null>(null);
  const close = useCallback(() => {
    if (!back.current?.()) setOpen(null);
  }, []);

  if (!launch) {
    return (
      <>
        <EmptyList words="No launches yet" />
        <LaunchButton />
      </>
    );
  }
  const which = whichOf(launch, launches);
  const name = `$${launch.ticker}${which ? ` ${which}` : ""}`;
  return (
    <>
      {launches.length > 1 ? (
        <div className={s.chips} role="radiogroup" aria-label="Launch">
          {launches.map((l) => {
            const also = whichOf(l, launches);
            return (
              <button key={l.mint} type="button" role="radio" aria-checked={l.mint === launch.mint} className={cn(s.chip, l.mint === launch.mint && s.chipOn)} onClick={() => onPick(l.mint)}>
                <LaunchArt launch={l} size={22} plate={0} />${l.ticker}
                {also ? <span className={s.which}> {also}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className={s.head}>
        <LaunchArt launch={launch} />
        <span className={s.rowWords}>
          <span className={cn(s.headName, "block")}>{name}</span>
          <span className={cn(s.rowUnder, "block")}>
            {contractWord(launch)} · {phaseWords(launch)}
          </span>
        </span>
        <span className={s.tools}>
          <button type="button" className={s.round} aria-label={`${name} chart`} onClick={() => openTokenSemi(pageLaunch(launch))}>
            <ChartLine size={17} strokeWidth={2.1} />
          </button>
          <button type="button" className={s.round} aria-label={`${name} community`} onClick={() => router.push(`/c/${encodeURIComponent(launch.mint)}`)}>
            <MessagesSquare size={17} strokeWidth={2.1} />
          </button>
        </span>
      </div>
      <p className={s.label}>Market cap</p>
      <p className={s.total}>{launch.marketCapUsd > 0 ? usdCompact(launch.marketCapUsd, 2) : "—"}</p>
      <div className={s.under}>
        <p className={s.week}>
          {launch.marketCapUsd > 0 ? (
            <>
              <Move pct={launch.change24hPct} /> 24h
            </>
          ) : (
            "No trades yet"
          )}
        </p>
      </div>
      <div className={s.tiles}>
        <Box name="Price" figure={usdPrice(launch.priceUsd)} />
        <Box name="Holders" figure={countCompact(launch.holderCount)} />
        <Box name="24h volume" figure={usdCompact(launch.volume24hUsd)} />
        {launch.phase === "graduated" ? (
          <Box name="In the pool" figure={usdCompact(pool.usd)} />
        ) : (
          <Box name="Bonded" figure={launch.graduationPct === null ? "—" : `${Math.round(launch.graduationPct)}%`} />
        )}
      </div>
      <div className={s.listHead}>
        <h2 className={s.listTitle}>Controls</h2>
      </div>
      <div className={s.rows}>
        {controlsOf(launch, found[launch.mint] ?? null, pool).map((c) => (
          <DoorRow key={c.control} mark={MARKS[c.control]} name={TITLES[c.control]} under={c.under} onClick={() => setOpen(c.control)} dialog />
        ))}
      </div>
      {open ? (
        <ChartSheet title={`${TITLES[open]} · ${name}`} onClose={close} wide>
          <ControlBody control={open} launch={launch} demo={demo} found={found[launch.mint] ?? null} pool={{ usd: pool.usd, read: pool.read }} back={back} />
        </ChartSheet>
      ) : null}
      {portal}
    </>
  );
}
