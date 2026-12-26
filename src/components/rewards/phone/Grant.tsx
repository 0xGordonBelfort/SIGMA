"use client";

// The Zero Capital grant's drawer: the creator's own tokens, what opens them,
// and the slide that claims them.
//
// What the chain holds, its clock and what a slide signs are useZeroCapGrant's
// (dashboard/ZeroCapGrantCard.tsx), the engine under the desktop's own card.
// This file only draws. The grant opens when the coin's market cap has stood at
// its unlock for a while, from the moment somebody starts the clock; or, whatever
// the price does, when the coin graduates.

import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { formatShare, useZeroCapGrant } from "@/components/dashboard/ZeroCapGrantCard";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { cn } from "@/lib/utils";
import { FINAL_SUPPLY_BASE_UNITS, GRANT_BASE_UNITS, GRANT_SHARE_COPY, UNLOCK_MCAP_USD } from "@/lib/zerocap/constants";
import { zerocapChallengeLevel } from "@/lib/zerocap/pda";
import { Foot, Lead, Pane, untilWords, useTick, type Slide } from "./DrawerParts";
import c from "./controls.module.css";

type Grant = ReturnType<typeof useZeroCapGrant>;

function Drawn({ launch, g }: { launch: CreatorLaunchVM; g: Grant }) {
  const { price } = useNativeUsd(launch.chain);
  if (g.solana && g.configured && g.state.kind === "loading") return <WaitingRows rows={3} />;
  if (!g.read) return <ReadAgain onAgain={() => void g.refresh()} />;
  const { grant, fdvLamports, mintSupply, unlock, chainNow } = g.read;

  const usd = (lamports: bigint | null) => (lamports === null || price === null ? null : (Number(lamports) / 1e9) * price);
  const now = usd(fdvLamports);
  const opensAt = usdCompact(usd(grant.unlockFdvLamports));
  const mine = mintSupply && mintSupply > 0n ? Number(grant.amount) / Number(mintSupply) : null;
  // Once it has graduated the curve's own figure stands still: the pool has the
  // price.
  const onPool = g.read.marketStatus === "graduated";
  const worth = onPool ? (launch.priceUsd ? (Number(grant.amount) / 1e6) * launch.priceUsd : null) : mine === null || now === null ? null : mine * now;
  const left = Math.max(0, Number(g.windowEndsAt - chainNow)) * 1_000;
  const at = fdvLamports === null ? 0 : Math.min(1, Number(fdvLamports) / Number(grant.unlockFdvLamports));

  const slide = ((): Slide | null => {
    if (g.claimed) return null;
    if (g.unlocked) {
      const who = g.isCreator ? null : g.walletAddress ? `Connect ${shortWallet(grant.creator.toBase58())}` : "Connect your wallet";
      return { id: "claim", label: g.busy === "claim" ? "Claiming…" : (who ?? "Slide to claim it"), ready: g.canClaim, busy: g.busy === "claim", go: () => void g.send("claim") };
    }
    const off = g.holdRunning ? (g.dipped ? `Back over ${opensAt} to claim` : `Opens in ${untilWords(left)}`) : unlock === "not_armed" ? (g.walletAddress ? null : "Connect your wallet") : `Opens at ${opensAt}`;
    return { id: "clock", label: g.busy === "arm" ? "Starting it…" : (off ?? "Slide to start the clock"), ready: off === null && g.canArm, busy: g.busy === "arm", go: () => void g.send("arm") };
  })();

  const state = g.claimed ? { word: "Claimed", tone: c.offWord } : g.unlocked ? { word: "Open", tone: c.good } : g.holdRunning ? { word: "Clock running", tone: undefined } : { word: "Locked", tone: c.warn };
  return (
    <>
      <Lead
        name="Your grant"
        note={<span className={state.tone}>{state.word}</span>}
        figure={(Number(grant.amount) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}
        of={` ${launch.ticker}`}
      >
        <p className={c.sub}>
          {mintSupply && mintSupply > 0n ? `${formatShare(grant.amount, mintSupply)}% of supply` : GRANT_SHARE_COPY}
          {worth === null ? null : ` · ${usdCompact(worth, 2)} now`}
        </p>
      </Lead>
      {g.claimed ? null : (
        <div>
          <div className={cn(c.fill, "!mt-0")} aria-hidden="true">
            <i className={cn((g.unlocked || at >= 1) && c.pipMet)} style={{ width: `${(g.unlocked ? 1 : at) * 100}%` }} />
          </div>
          <p className={c.sub}>
            {g.unlocked
              ? onPool
                ? "It graduated, so it's yours"
                : `It held. Claim it while it's over ${opensAt}`
              : g.holdRunning
                ? `Under ${usdCompact(usd(g.level))} the clock resets`
                : at >= 1
                  ? `It's over ${opensAt}`
                  : `${usdCompact(now)} of the ${opensAt} it needs`}
          </p>
        </div>
      )}
      {g.claimed || g.unlocked ? null : (
        <div className={c.panes}>
          <Pane name="Opens at" figure={opensAt} under="Or at graduation" />
          {g.holdRunning ? <Pane name="Time left" figure={left > 0 ? untilWords(left) : "Done"} /> : <Pane name="Has to hold for" figure={untilWords(Number(grant.unlockWindowSeconds) * 1_000)} under="Once it starts" />}
        </div>
      )}
      <Foot said={g.notice ? { kind: g.notice.tone, text: g.notice.did === "arm" ? "The clock is running" : g.notice.did === "claim" ? "It's in your wallet" : g.notice.text } : null} slide={slide} />
    </>
  );
}

function Real({ launch }: { launch: CreatorLaunchVM }) {
  return <Drawn launch={launch} g={useZeroCapGrant(launch)} />;
}

/** A sample launch's: useZeroCapGrant's twin. It moves as a real one does and
 *  sends nothing. */
function Sample({ launch }: { launch: CreatorLaunchVM }) {
  const { price } = useNativeUsd(launch.chain);
  const [armedAt, setArmedAt] = useState(0n);
  const [claimedAt, setClaimedAt] = useState(0n);
  const [busy, setBusy] = useState<Grant["busy"]>(null);
  const [notice, setNotice] = useState<Grant["notice"]>(null);
  useTick(15_000);
  const chainNow = BigInt(Math.floor(Date.now() / 1_000));
  const lamports = (usd: number) => BigInt(Math.round((usd / (price ?? 1)) * 1e9));
  const unlockFdvLamports = lamports(UNLOCK_MCAP_USD);
  const fdvLamports = lamports(launch.marketCapUsd);
  const window = 3_600n;
  const there = fdvLamports >= unlockFdvLamports;
  const held = armedAt !== 0n && chainNow - armedAt >= window;
  const read: NonNullable<Grant["read"]> = {
    grant: {
      mint: PublicKey.default,
      creator: PublicKey.default,
      amount: GRANT_BASE_UNITS,
      unlockFdvLamports,
      grantedAt: 0n,
      claimedAt,
      bump: 0,
      vaultBump: 0,
      unlockWindowSeconds: window,
      challengeBandBps: 1_000,
      armedAt,
      armedFdvLamports: fdvLamports,
    },
    fdvLamports,
    mintSupply: FINAL_SUPPLY_BASE_UNITS,
    marketStatus: "active",
    chainNow,
    unlock: !there ? "locked" : armedAt === 0n ? "not_armed" : held ? "unlocked" : "window_not_elapsed",
  };
  const claimed = claimedAt !== 0n;
  const unlocked = read.unlock === "unlocked";
  const g: Grant = {
    solana: true,
    configured: true,
    walletAddress: launch.mint,
    state: price === null ? { kind: "loading" } : { kind: "ready", read },
    read: price === null ? null : read,
    busy,
    notice,
    refresh: async () => {},
    send: async (which) => {
      setBusy(which);
      setNotice(null);
      await new Promise((done) => setTimeout(done, 900));
      (which === "arm" ? setArmedAt : setClaimedAt)(BigInt(Math.floor(Date.now() / 1_000)));
      setNotice({ tone: "ok", did: which, text: "" });
      setBusy(null);
    },
    claimed,
    isCreator: true,
    unlocked,
    holdRunning: !claimed && armedAt !== 0n && !unlocked,
    dipped: false,
    canArm: !claimed && read.unlock === "not_armed" && busy === null,
    canClaim: !claimed && unlocked && busy === null,
    level: zerocapChallengeLevel(unlockFdvLamports, 1_000),
    windowEndsAt: armedAt + window,
  };
  return <Drawn launch={launch} g={g} />;
}

export function GrantBody({ launch, demo }: { launch: CreatorLaunchVM; demo: boolean }) {
  return demo ? <Sample launch={launch} /> : <Real launch={launch} />;
}
