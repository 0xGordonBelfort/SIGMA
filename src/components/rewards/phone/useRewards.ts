"use client";

// Everything the Rewards page knows: what was earned (/api/rewards), today's
// prices, what waits to be claimed (the referral money there, the launch fees
// in the wallet's own vaults), and what was claimed since the page opened.

import { useCallback, useMemo, useState } from "react";
import { useRead } from "@/components/token/phone/useRead";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { sumPaid, usdOf, type ClaimRow, type Rates, type RewardsAnswer } from "@/lib/rewards/types";
import { claimEach, savedClaims, saveClaim, type Claimed, type ClaimPart, type Vaults } from "./claims";
import { REFERRAL_CLAIM_MIN_CENTS, claimReferralRewards } from "./referralClaim";

export interface Rewards {
  answer: RewardsAnswer | null;
  failed: boolean;
  again: () => void;
  rates: Rates;
  /** Dollars waiting. Null: not known yet. */
  waiting: { referral: number | null; creator: number | null; total: number | null };
  /** What the slide would bring in now. */
  claimable: number;
  claiming: boolean;
  claim: () => Promise<Claimed>;
  /** What the last slide could not bring in, and why. */
  refused: Claimed["refused"];
  claims: ClaimRow[];
  /** For the wallet's reader (CreatorVaults): not mounted over a sample. */
  readsVaults: boolean;
  turn: number;
  onVaults: (vaults: Vaults) => void;
}

export function useRewards(who: string, hasLaunches: boolean): Rewards {
  // The reader's own clock. The server has none, so it asks for nothing.
  const [offset] = useState(() => (typeof window === "undefined" ? null : new Date().getTimezoneOffset()));
  const { data: answer, failed, reload } = useRead<RewardsAnswer>(offset === null ? null : `/api/rewards?offset=${offset}`);
  const sol = useNativeUsd("solana").price;
  const eth = useNativeUsd("robinhood").price;
  const rates = useMemo<Rates>(() => ({ sol, eth }), [sol, eth]);
  const [vaults, setVaults] = useState<Vaults>({ read: false, parts: null });
  const [turn, setTurn] = useState(0);
  const [claiming, setClaiming] = useState(false);
  /** Claimed since the page opened, by key. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<Claimed["refused"]>([]);
  const [here, setHere] = useState<ClaimRow[]>([]);
  const sample = answer?.sample ?? null;

  const parts = useMemo<ClaimPart[]>(() => {
    if (!answer) return [];
    const all: ClaimPart[] = [];
    if (answer.waitingCents > 0) {
      all.push({
        key: "referral",
        name: "Referral rewards",
        paid: { cents: answer.waitingCents, sol: 0, eth: 0 },
        claim: sample ? sampleClaim : () => claimReferralRewards(answer.waitingCents),
      });
    }
    if (sample) all.push({ key: "sample", name: "Launch fees", paid: { cents: sample.creatorWaitingCents, sol: 0, eth: 0 }, claim: sampleClaim });
    else all.push(...(vaults.parts ?? []));
    return all;
  }, [answer, sample, vaults]);

  const left = parts.filter((p) => !gone.has(p.key));
  const ready = left.filter((p) => p.key !== "referral" || p.paid.cents >= REFERRAL_CLAIM_MIN_CENTS);
  const usd = (list: readonly ClaimPart[]) => usdOf(sumPaid(list.map((p) => p.paid)), rates);
  const referral = answer ? usd(left.filter((p) => p.key === "referral")) : null;
  // A person with no launch has no vault to wait for; one whose vaults have
  // not answered is not told "nothing".
  const creator = answer && (sample || vaults.parts || !hasLaunches) ? usd(left.filter((p) => p.key !== "referral")) : null;

  const claim = async (): Promise<Claimed> => {
    setClaiming(true);
    setRefused([]);
    const end = await claimEach(ready, (part, tx, done) => {
      setGone((keys) => new Set(keys).add(part.key));
      const row: ClaimRow = { at: new Date().toISOString(), name: part.name, paid: part.paid, tx, done };
      // The server keeps the referral claims itself; a sample's are not kept at
      // all.
      if (sample) setHere((h) => [row, ...h]);
      else if (part.key === "referral") reload();
      else setHere(saveClaim(who, row));
    });
    setRefused(end.refused);
    setClaiming(false);
    return end;
  };

  const again = useCallback(() => {
    reload();
    setTurn((n) => n + 1);
  }, [reload]);

  const claims = useMemo(() => {
    const mine = here.length > 0 || sample || typeof window === "undefined" ? here : savedClaims(who);
    return [...mine, ...(answer?.claims ?? [])].sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [answer, here, sample, who]);

  return {
    answer,
    failed,
    again,
    rates,
    // With no wallet here to read, the total is what is known to wait.
    waiting: { referral, creator, total: referral === null || (creator === null && !vaults.read) ? null : referral + (creator ?? 0) },
    claimable: usd(ready) ?? 0,
    claiming,
    claim,
    refused,
    claims,
    readsVaults: answer !== null && !sample,
    turn,
    onVaults: setVaults,
  };
}

/** The Demo switch's sample is claimed like a real one and sends nothing. */
async function sampleClaim(): Promise<{ tx: null; state: "done" }> {
  await new Promise((r) => setTimeout(r, 900));
  return { tx: null, state: "done" };
}
