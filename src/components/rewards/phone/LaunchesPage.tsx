"use client";

// Page two: the tokens the reader launched, and how they are doing. The
// desktop's "My launches", drawn as page one is.
//
// A tap on a launch opens its controls (page three).

import { useRouter } from "next/navigation";
import { useState } from "react";
import { EmptyList } from "@/components/token/phone/TabParts";
import { countCompact, usdCompact } from "@/components/token/phone/phoneTokenMath";
import type { CreatorLaunchVM, DashboardData } from "@/lib/dashboard/types";
import { cn } from "@/lib/utils";
import { contractWord, phaseWords, whichOf } from "./launch";
import { RocketMark } from "./marks";
import { Box, LaunchArt, Move, Pills } from "./parts";
import s from "./rewards.module.css";

type Phase = "all" | CreatorLaunchVM["phase"];
const PHASES: readonly { key: Phase; label: string }[] = [
  { key: "all", label: "All" },
  { key: "live", label: "Live" },
  { key: "graduated", label: "Graduated" },
  { key: "presale", label: "Presale" },
];

/** What every launch together was worth a day ago, against now. */
function moveOf(launches: readonly CreatorLaunchVM[]): number | null {
  let now = 0;
  let before = 0;
  for (const l of launches) {
    if (l.change24hPct <= -100) continue;
    now += l.marketCapUsd;
    before += l.marketCapUsd / (1 + l.change24hPct / 100);
  }
  return before > 0 ? (now / before - 1) * 100 : null;
}

export function LaunchButton() {
  const router = useRouter();
  return (
    <button type="button" className={s.go} onClick={() => router.push("/launchpad?create=coin")}>
      <RocketMark size={16} />
      Launch a token
    </button>
  );
}

export function LaunchesPage({ creator, onManage }: { creator: DashboardData; onManage: (mint: string) => void }) {
  const { launches } = creator;
  const [phase, setPhase] = useState<Phase>("all");
  const sum = (of: (l: CreatorLaunchVM) => number) => launches.reduce((a, l) => a + of(l), 0);
  const count = (p: CreatorLaunchVM["phase"]) => launches.filter((l) => l.phase === p).length;
  // A launch nobody has traded has no cap yet, which is not a cap of nothing.
  const cap = sum((l) => l.marketCapUsd);
  const move = moveOf(launches);
  const shown = phase === "all" ? launches : launches.filter((l) => l.phase === phase);
  return (
    <>
      <p className={s.label}>Combined market cap</p>
      <p className={s.total}>{cap > 0 || launches.length === 0 ? usdCompact(cap, 2) : "—"}</p>
      <div className={s.under}>
        <p className={s.week}>
          {move === null ? null : (
            <>
              <Move pct={move} /> 24h
            </>
          )}
        </p>
      </div>
      <div className={s.tiles}>
        <Box name="24h volume" figure={usdCompact(sum((l) => l.volume24hUsd))} under={`${launches.length} ${launches.length === 1 ? "launch" : "launches"}`} />
        <Box name="Holders" figure={countCompact(sum((l) => l.holderCount))} under={`${count("graduated")} graduated`} />
      </div>
      <LaunchButton />
      <div className={s.listHead}>
        <h2 className={s.listTitle}>My launches</h2>
        {launches.length > 1 ? <Pills label="Which launches" options={PHASES.filter((p) => p.key !== "presale" || count("presale") > 0)} value={phase} onPick={setPhase} /> : null}
      </div>
      {shown.length === 0 ? (
        <EmptyList words={launches.length === 0 ? "No launches yet" : "None here yet"} />
      ) : (
        <div className={s.rows}>
          {shown.map((l) => {
            const which = whichOf(l, launches);
            return (
              <button key={l.mint} type="button" className={cn(s.row, s.rowTall)} onClick={() => onManage(l.mint)}>
                <LaunchArt launch={l} />
                <span className={s.rowWords}>
                  <span className={cn(s.rowName, "block")}>
                    ${l.ticker}
                    {which ? <span className={s.which}> {which}</span> : null}
                  </span>
                  <span className={cn(s.rowUnder, "block")}>
                    {contractWord(l)} · {phaseWords(l)}
                  </span>
                </span>
                <span className={s.rowRight}>
                  <span className={cn(s.rowFigure, "block")}>{l.marketCapUsd > 0 ? usdCompact(l.marketCapUsd, 2) : "—"}</span>
                  {l.marketCapUsd > 0 ? (
                    <span className={cn(s.rowMove, "block")}>
                      <Move pct={l.change24hPct} />
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
