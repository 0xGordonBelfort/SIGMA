"use client";

// Big Red's drawer: what is in the pot, what a fire does with it, who fires it,
// and the slide that does.
//
// Founder, 2026-12-25: "We should be using the slide buttons more. That way no
// one accidentally saves changes they don't want" … "Especially when deploying
// the big red button funds". So the pot moves by a slide alone. And of the five
// buttons this drawer opened with ("Can you explain to me all those button
// options"), two are left: Add money and Withdraw.
//
// How it works is theirs of the same day too: "It can be set to automatic fire
// or you can choose to manually fire the buy back function" … a "sliding scale
// for % between injecting liquidity and the buy back on the chart. The buy back
// always takes place first then the liquidity injection".
//
// What the chain holds, who may do what and what a slide signs are useBigRed's
// and bigRedOnSolana's (dashboard/DashboardPanels.tsx), the engine under the
// desktop's own cards. This file only draws, and says it in fewer words.

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { bigRedOnSolana, useBigRed } from "@/components/dashboard/DashboardPanels";
import { TargetField } from "@/components/token/phone/TargetField";
import { countCompact, usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { readTarget } from "@/components/token/phone/targetPick";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { CONTRACT_READ_BACK_LABEL, bigRedNotOffered } from "@/lib/dashboard/readBack";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { BIG_RED_GRADUATION_SOL_LAMPORTS, bigRedMcapUsdAtGraduationDepth, bigRedTargetLamportsForMcap } from "@/lib/launchpad/bigRed";
import { feeLabel, splitCutsForTier } from "@/lib/launchpad/fees";
import { largeTierLineUsd } from "@/lib/solana/dexPoolDecode";
import { BIG_RED_BUYBACK_BPS_DEFAULT, BIG_RED_BUYBACK_BPS_MAX, BIG_RED_BUYBACK_BPS_MIN, type BigRedBlocker } from "@/lib/solana/programs";
import { cn } from "@/lib/utils";
import { ActsFoot, Lead, Pane, type Act, type Other, type Said, type Slide } from "./DrawerParts";
import { useSampleBigRed, type BigRedEngine } from "./bigRedSample";
import { splitOf } from "./launch";
import { useTier } from "./tier";
import c from "./controls.module.css";
import s from "./rewards.module.css";

interface Drawn {
  launch: CreatorLaunchVM;
  b: BigRedEngine;
  /** The creator's part of every trade, which is what fills the pot. */
  share: string;
}

/** Dollars short enough for a slide: "$6,390", "$1.24M", "$4.15". */
function brief(usd: number): string {
  if (usd >= 1_000_000) return usdCompact(usd, 2);
  // To the cent first: a hundred sent in SOL comes back a hair under it.
  return Math.round(usd * 100) >= 100_00 ? `$${Math.round(usd).toLocaleString("en-US")}` : usdFull(usd);
}

/** A market cap read back from the chain, where it stands in the pool's own
 *  coin: as round as it was typed, whatever that coin has done since. */
const round = (usd: number) => Number(usd.toPrecision(3));

const LEAST = BIG_RED_BUYBACK_BPS_MIN / 100;
const MOST = BIG_RED_BUYBACK_BPS_MAX / 100;

/** What a fire does with the money: this much buys the coin back, and the rest
 *  goes into its pool. Slid along, where it can still be moved. */
function Parts({ buyback, onPick }: { buyback: number; onPick: ((pct: number) => void) | null }) {
  const bar = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const go = (pct: number) => {
    const next = Math.max(LEAST, Math.min(MOST, Math.round(pct)));
    if (onPick && next !== buyback) onPick(next);
  };
  const under = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect();
    if (box && box.width > 0) go(((clientX - box.left) / box.width) * 100);
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    setHeld(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: it still follows while the finger stays on it.
    }
    under(e.clientX);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key];
    const to = step !== undefined ? buyback + step : e.key === "Home" ? LEAST : e.key === "End" ? MOST : null;
    if (to === null) return;
    e.preventDefault();
    go(to);
  };
  const line = (
    <div className={c.partsLine}>
      <i className={c.partBuy} style={{ flex: buyback }} />
      {buyback < 100 ? <i className={c.partPool} style={{ flex: 100 - buyback }} /> : null}
    </div>
  );
  return (
    <div>
      <div className={c.partNames}>
        <span>
          <i className={c.partBuy} aria-hidden="true" />
          Buyback <b>{buyback}%</b>
        </span>
        <span>
          <i className={c.partPool} aria-hidden="true" />
          Liquidity <b>{100 - buyback}%</b>
        </span>
      </div>
      {onPick ? (
        <div
          ref={bar}
          role="slider"
          tabIndex={0}
          aria-label="Buyback share"
          aria-valuemin={LEAST}
          aria-valuemax={MOST}
          aria-valuenow={buyback}
          aria-valuetext={`${buyback}% buyback, ${100 - buyback}% liquidity`}
          className={c.parts}
          onPointerDown={down}
          onPointerMove={(e) => held && under(e.clientX)}
          onPointerUp={() => setHeld(false)}
          onPointerCancel={() => setHeld(false)}
          onKeyDown={key}
        >
          {line}
          {/* The grip stays on the bar at either end of it. */}
          <span className={c.partsGrip} style={{ left: `clamp(4px, ${buyback}%, 100% - 4px)` }} aria-hidden="true" />
        </div>
      ) : (
        <div className={cn(c.parts, c.partsStill)} aria-hidden="true">
          {line}
        </div>
      )}
    </div>
  );
}

const QUICK = [25, 100, 500] as const;

/** How much goes in: typed, or one tap on a round figure. In the pair's own
 *  coin where the pot is kept in one. */
function Amount({ typed, onType, coin }: { typed: string; onType: (v: string) => void; coin: string | null }) {
  return (
    <div className={cn(c.amount, coin && c.amountOnly)}>
      <label className={c.box}>
        {coin ? null : "$"}
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-label={coin ? `Amount in ${coin}` : "Amount in dollars"}
          value={typed}
          onChange={(e) => onType(e.target.value.replace(/[^\d.]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        {coin}
      </label>
      {coin
        ? null
        : QUICK.map((n) => (
            <button key={n} type="button" className={cn(c.quiet, Number(typed) === n && c.choiceOn)} onClick={() => onType(String(n))}>
              ${n}
            </button>
          ))}
    </div>
  );
}

/** What went through, in the drawer's few words. */
function useSaid(b: BigRedEngine, words: Partial<Record<Exclude<BigRedEngine["busy"], null>, string>>): Said | null {
  if (!b.notice) return null;
  return b.notice.kind === "err" ? { kind: "err", text: b.notice.text } : { kind: "ok", text: words[b.notice.did] ?? "Done" };
}

const WHY: Partial<Record<BigRedBlocker, string>> = {
  POOL_NOT_READY: "Fires once it graduates",
  POT_BELOW_FLOOR: "Too little in the pot yet",
};

/** On Solana the creator sets it whenever they like. */
function OnSolana({ launch, b, share, setAsideBps }: Drawn & { setAsideBps: number }) {
  const [typed, setTyped] = useState("");
  // Picked here and not saved yet: whether it fires by itself, and the market
  // cap it does at. Undefined is as the chain has it.
  const [auto, setAuto] = useState<boolean | undefined>(undefined);
  const [cap, setCap] = useState<number | null | undefined>(undefined);
  // What the last save was, for the word it comes back with.
  const [saved, setSaved] = useState("Saved");
  const said = useSaid(b, { fire: "Fired. Tokens and liquidity are in your wallet", topup: "Added to the pot", reclaim: "It's in your wallet", configure: saved });
  if (b.read?.reason === "BIG_RED_STATE_MISSING") return <EmptyList words="This launch has no Big Red" />;
  if (b.serverError || (b.read && !b.read.view)) return <ReadAgain onAgain={() => void b.refresh()} />;
  const v = b.read?.view;
  if (!v) return <WaitingRows rows={3} />;

  const r = bigRedOnSolana({ launch, view: v, usd: b.usd, walletAddress: b.walletAddress, splitDraft: b.splitDraft, goldStandard: bigRedNotOffered(b.readBack) });
  const price = b.usd.nativeUsd;
  const pot = BigInt(v.pot.raw);
  const one = BigInt(v.pot.fireable);
  const on = v.state.enabled;
  const free = b.busy === null;
  // A pair's pot is kept in the coin it is paired with, and named in it.
  const inPair = (raw: bigint) => r.fmtInMarketUnit(raw.toString());
  const full = (raw: bigint) => (r.isQuote ? inPair(raw) : price === null ? "—" : usdFull((Number(raw) / 1e9) * price));
  const few = (raw: bigint) => (r.isQuote ? inPair(raw) : price === null ? "" : brief((Number(raw) / 1e9) * price));
  const who = r.isCreator ? null : b.walletAddress ? `Connect ${shortWallet(v.creator)}` : "Connect your wallet";

  // ── Who fires it. The chain's own trigger is an amount in the coin's pool;
  // here it is the market cap that amount means (lib/launchpad/bigRed).
  const rate = { solUsd: price ?? 0, marketingAllocationBps: setAsideBps };
  const capAt = (targetLamports: bigint) => (r.isQuote ? null : bigRedMcapUsdAtGraduationDepth({ targetLamports, ...rate }));
  const chainRaw = r.autoArmed ? capAt(r.targetSol) : null;
  const chainCap = chainRaw === null ? null : round(chainRaw);
  // Over the line a pool is large from, the chain never lets the automatic fire
  // through. It is a line in SOL; this is what it is in dollars.
  const line = largeTierLineUsd(price ?? 0);
  const choosable = !r.notOffered && !r.isQuote && !v.state.autoFired && !v.pool?.largeTier;
  const isAuto = choosable && (auto ?? r.autoArmed);
  const at = cap === undefined ? chainCap : cap;
  const now = launch.marketCapUsd > 0 ? launch.marketCapUsd : capAt(BIG_RED_GRADUATION_SOL_LAMPORTS);
  const each = now === null ? null : launch.priceUsd && launch.marketCapUsd > 0 ? launch.priceUsd : now / 1e9;
  const fireChanged = choosable && (isAuto !== r.autoArmed || (isAuto && cap !== undefined && at !== chainCap));
  const target = !choosable ? r.configureTargetSol : !isAuto ? 0n : cap === undefined && r.autoArmed ? r.targetSol : at === null ? null : bigRedTargetLamportsForMcap({ mcapUsd: at, ...rate });
  const wrong = !isAuto
    ? null
    : price === null
      ? "No price right now"
      : at === null
        ? "Pick a market cap"
        : !fireChanged
          ? null
          : at > line
            ? `Pick one under ${usdCompact(line)}`
            : v.pool?.graduated && at <= launch.marketCapUsd
              ? `Pick one over ${usdCompact(launch.marketCapUsd, 2)}`
              : null;
  const changed = r.splitChanged || fireChanged;
  const undo = () => {
    b.setSplitDraft(null);
    setAuto(undefined);
    setCap(undefined);
  };
  const configuring = b.busy === "configure";
  const save = (word: string) => {
    if (target === null) return;
    setSaved(word);
    void b.onSolana.configure(true, r.splitInRange ? r.draftBps : BIG_RED_BUYBACK_BPS_DEFAULT, target).then((through) => {
      if (through) undo();
    });
  };

  const out: Slide = {
    id: "out",
    label: b.busy === "reclaim" ? "Withdrawing…" : (who ?? `Slide to withdraw ${few(pot)}`.trim()),
    ready: !who && pot > 0n && free,
    busy: b.busy === "reclaim",
    go: () => void b.onSolana.withdraw(),
  };
  const n = Number(typed);
  const add = !(n > 0) ? null : r.isQuote ? BigInt(Math.round(n * 10 ** (v.quote?.decimals ?? 0))) : price === null ? null : BigInt(Math.round((n / price) * 1e9));
  const addMoney: Act = {
    name: "Add money",
    ask: <Amount typed={typed} onType={setTyped} coin={r.isQuote ? r.pairLabel : null} />,
    slide: {
      id: "add",
      label: b.busy === "topup" ? "Adding…" : !b.walletAddress ? "Connect your wallet" : add === null ? "Pick an amount" : `Slide to add ${r.isQuote ? inPair(add) : brief(n)}`,
      ready: !!b.walletAddress && add !== null && free,
      busy: b.busy === "topup",
      go: () => {
        if (add !== null) void b.onSolana.topUp(add).then((through) => through && setTyped(""));
      },
    },
  };

  const main = ((): { slide: Slide | null; other?: Other } => {
    if (r.notOffered) return { slide: pot > 0n ? out : null };
    if (!on) {
      const off = who ?? (r.enableBlocked ? (r.devShareIsZero ? "Your share is 0%" : "Not on this launch") : wrong);
      return {
        slide: { id: "on", label: configuring ? "Turning it on…" : (off ?? "Slide to turn it on"), ready: off === null && free, busy: configuring, go: () => save("Big Red is on") },
      };
    }
    if (changed) {
      const off = who ?? wrong;
      return {
        slide: {
          id: "save",
          label: configuring ? "Saving…" : (off ?? (fireChanged ? "Slide to save" : `Slide to save ${r.buyback} / ${r.lp}`)),
          ready: off === null && r.splitInRange && free,
          busy: configuring,
          go: () => save("Saved"),
        },
        other: { label: "Undo", ready: free, go: undo },
      };
    }
    const can = r.canAuto || r.canManual;
    const blocker = v.plan.manualBlockers[0];
    const off = can ? null : (who ?? (blocker === "POT_BELOW_FLOOR" && pot === 0n ? "The pot is empty" : ((blocker && WHY[blocker]) ?? "Not ready to fire")));
    return {
      slide: {
        id: "fire",
        tone: "red",
        label: b.busy === "fire" ? "Firing…" : (off ?? `Slide to fire ${few(one)}`.trim()),
        ready: can && free,
        busy: b.busy === "fire",
        go: () => void b.onSolana.fire(),
      },
    };
  })();

  const withdraw: Act[] = pot > 0n && !r.notOffered ? [{ name: "Withdraw", slide: out }] : [];
  // Set to a market cap no automatic fire is let through at.
  const never = on && !changed && isAuto && chainRaw !== null && line > 0 && chainRaw > line * 1.01;
  const sub = r.handedOver
    ? "Your fees go to a fee sharing list now"
    : r.notOffered
      ? `Not on a ${CONTRACT_READ_BACK_LABEL[b.readBack]} launch`
      : never
        ? null
        : on && !v.migrated
          ? `${share} of every trade goes in`
          : on && pot > 0n
            ? one < pot
              ? `One fire uses ${r.isQuote ? inPair(one) : few(one) || "—"}, the rest stays in`
              : "One fire uses all of it"
            : `${share} of every trade comes to you`;
  const locked = !!who || !free;
  return (
    <>
      <Lead
        name={on || pot > 0n ? "In the pot" : "Big Red"}
        note={on || pot > 0n ? <span className={on ? c.good : c.offWord}>{on ? "On" : "Off"}</span> : null}
        figure={on || pot > 0n ? full(pot) : "Off"}
      >
        <p className={cn(c.sub, never && c.warn)}>{sub ?? `Only fires itself under ${usdCompact(line)}`}</p>
      </Lead>
      {r.notOffered ? null : <Parts buyback={r.buyback} onPick={locked ? null : (pct) => b.setSplitDraft(pct * 100)} />}
      {choosable ? (
        <div className={c.choice} role="radiogroup" aria-label="How it fires">
          <button type="button" role="radio" aria-checked={isAuto} disabled={locked} className={cn(c.choiceItem, isAuto && c.choiceOn)} onClick={() => setAuto(true)}>
            Automatic
          </button>
          <button type="button" role="radio" aria-checked={!isAuto} disabled={locked} className={cn(c.choiceItem, !isAuto && c.choiceOn)} onClick={() => setAuto(false)}>
            Manual
          </button>
        </div>
      ) : on ? (
        <div className={s.fact}>
          <span>Automatic</span>
          <b>{v.state.autoFired ? "Already fired" : r.isQuote ? (r.targetSol > 0n ? "On" : "Off") : `Only under ${usdCompact(line)}`}</b>
        </div>
      ) : null}
      {isAuto && now !== null && each !== null ? (
        <TargetField
          label="Fires once at"
          read={readTarget({ priceNow: each, capNow: now, set: at === null ? null : (at * each) / now, unit: "mc" })}
          priceNow={each}
          capNow={now}
          onTarget={(priceUsd) => setCap(priceUsd === null ? null : Math.round((priceUsd * now) / each))}
        />
      ) : null}
      <ActsFoot
        acts={on ? [addMoney, ...withdraw] : withdraw}
        slide={main.slide}
        other={main.other}
        said={changed && said?.kind === "ok" ? null : said}
        sent={b.notice?.kind === "ok" ? b.notice : null}
      />
    </>
  );
}

interface Take {
  id: string;
  name: string;
  figure: string;
  slide: Slide;
}

/** On Robinhood Chain the pot is a contract of its own, set for good when the
 *  coin is made. The creator's part of every trade is its own from the first;
 *  what waits for it at the launchpad and in the pool counts as in the pot, and
 *  comes in with the slide that needs it. What a fire buys stays in it until it
 *  is withdrawn. */
function OnRobinhood({ launch, b, share }: Drawn) {
  const [typed, setTyped] = useState("");
  const [take, setTake] = useState<string | null>(null);
  const said = useSaid(b, {
    fire: "Fired. It bought back and added liquidity",
    setpool: "Connected. It can fire now",
    topup: "Added to the pot",
    withdraw: "It's in your wallet",
    withdrawtokens: "The tokens are in your wallet",
    redeem: "The liquidity is in your wallet",
  });
  const read = b.evmRead;
  if (read && !read.available) return read.reason === "NO_VAULT" ? <EmptyList words="This launch has no Big Red" /> : <ReadAgain onAgain={() => void b.refresh()} />;
  if (!read) return <WaitingRows rows={3} />;
  const v = read.view;

  const price = b.usd.nativeUsd;
  const usd = (wei: bigint) => (price === null ? null : (Number(wei) / 1e18) * price);
  const few = (wei: bigint) => {
    const n = usd(wei);
    return n === null ? "" : brief(n);
  };
  const free = b.busy === null;
  const isCreator = !!b.walletAddress && b.walletAddress.toLowerCase() === v.creator.toLowerCase();
  const who = isCreator ? null : b.walletAddress ? `Connect ${shortWallet(v.creator)}` : "Connect your wallet";
  const signedIn = !!b.walletAddress;
  // The pool's own part comes in through the pool the pot is connected to.
  const pot = v.balanceWei + v.claimableWei + v.poolClaimableWei;
  const reach = v.balanceWei + v.claimableWei + (v.pool ? v.poolClaimableWei : 0n);
  const one = v.fireCapWei !== null && v.fireCapWei < reach ? v.fireCapWei : reach;

  const n = Number(typed);
  const add = n > 0 && price !== null ? BigInt(Math.round((n / price) * 1e9)) * 1_000_000_000n : null;
  const mine = (id: string, busy: BigRedEngine["busy"], doing: string, label: string, go: () => void): Slide => ({
    id,
    label: b.busy === busy ? doing : (who ?? label),
    ready: !who && free,
    busy: b.busy === busy,
    go,
  });

  const main = ((): Slide => {
    if (!v.pool && v.marketPool) return mine("connect", "setpool", "Connecting…", "Slide to connect its pool", () => void b.onRobinhood.setPool(v.vault, v.marketPool!));
    const off = who ?? (!v.pool ? "Fires once it graduates" : one === 0n ? "The pot is empty" : null);
    return {
      id: "fire",
      tone: "red",
      label: b.busy === "fire" ? "Firing…" : (off ?? `Slide to fire ${few(one)}`.trim()),
      ready: off === null && free,
      busy: b.busy === "fire",
      go: () => void b.onRobinhood.fireAll(v),
    };
  })();

  const bought = Number(v.tokensHeldRaw) / 1e18;
  const takes: Take[] = [
    ...(reach > 0n
      ? [{ id: "money", name: "Money", figure: few(reach) || "—", slide: mine("money", "withdraw", "Withdrawing…", `Slide to withdraw ${few(reach)}`.trim(), () => void b.onRobinhood.withdrawAll(v)) }]
      : []),
    ...(v.tokensHeldRaw > 0n
      ? [{ id: "tokens", name: "Tokens", figure: countCompact(bought), slide: mine("tokens", "withdrawtokens", "Withdrawing…", "Slide to withdraw tokens", () => void b.onRobinhood.withdrawTokens(v.vault, v.tokensHeldRaw)) }]
      : []),
    ...(v.poolShares > 0n
      ? [
          {
            id: "liquidity",
            name: "Liquidity",
            figure: v.liquidityWei === null ? "All" : few(v.liquidityWei) || "All",
            slide: mine("liquidity", "redeem", "Withdrawing…", "Slide to withdraw liquidity", () => void b.onRobinhood.redeem(v.vault, v.poolShares)),
          },
        ]
      : []),
  ];
  const taking = takes.find((t) => t.id === take) ?? takes[0];
  const acts: Act[] = [
    {
      name: "Add money",
      ask: <Amount typed={typed} onType={setTyped} coin={null} />,
      slide: {
        id: "add",
        label: b.busy === "topup" ? "Adding…" : !signedIn ? "Connect your wallet" : add === null ? "Pick an amount" : `Slide to add ${brief(n)}`,
        ready: signedIn && add !== null && free,
        busy: b.busy === "topup",
        go: () => {
          if (add !== null) void b.onRobinhood.topUp(v.vault, add).then((through) => through && setTyped(""));
        },
      },
    },
    ...(taking
      ? [
          {
            name: "Withdraw",
            ask:
              takes.length > 1 ? (
                <div className={c.takes} role="radiogroup" aria-label="What to withdraw">
                  {takes.map((t) => (
                    <button key={t.id} type="button" role="radio" aria-checked={t === taking} disabled={!free} className={cn(c.take, t === taking && c.choiceOn)} onClick={() => setTake(t.id)}>
                      {t.name}
                      <b>{t.figure}</b>
                    </button>
                  ))}
                </div>
              ) : undefined,
            slide: taking.slide,
          },
        ]
      : []),
  ];

  const at = v.autoTriggerMarketCapWei > 0n ? usd(v.autoTriggerMarketCapWei) : null;
  return (
    <>
      <Lead name="In the pot" note={<span className={c.good}>On</span>} figure={usdFull(usd(pot))}>
        <p className={c.sub}>{share} of every trade goes in</p>
      </Lead>
      <Parts buyback={v.buybackBps / 100} onPick={null} />
      <div className={c.panes}>
        {v.autoTriggerMarketCapWei > 0n ? (
          <Pane
            name="Automatic"
            figure={at === null ? "On" : `~${usdCompact(round(at), 2)}`}
            under={v.autoFired ? "Already fired" : v.canAutoFire ? "It's there" : launch.marketCapUsd > 0 ? `${usdCompact(launch.marketCapUsd)} now` : "Market cap"}
          />
        ) : (
          <Pane name="Automatic" figure="Off" under="You fire it" />
        )}
        {v.firings > 0n ? (
          <Pane name="Fired so far" figure={usdCompact(usd(v.totalFiredWei))} under={v.firings === 1n ? "Once" : `${v.firings} times`} />
        ) : (
          <Pane name="Fired so far" figure="Not yet" />
        )}
      </div>
      <ActsFoot acts={acts} slide={main} said={said} sent={b.notice?.kind === "ok" ? b.notice : null} />
    </>
  );
}

interface BodyProps {
  launch: CreatorLaunchVM;
  /** What its pre-launch set aside, minted on top: a market cap counts it. */
  setAsideBps: number;
}

function Pot({ launch, b, demo, setAsideBps }: BodyProps & { b: BigRedEngine; demo: boolean }) {
  const { tier } = useTier(launch, demo);
  if (!b.eligible) return <EmptyList words="Starts once it trades" />;
  const share = feeLabel(splitCutsForTier(tier, splitOf(launch)).dev);
  return b.isSolana ? <OnSolana launch={launch} b={b} share={share} setAsideBps={setAsideBps} /> : <OnRobinhood launch={launch} b={b} share={share} />;
}

function Real(props: BodyProps) {
  return <Pot {...props} b={useBigRed(props.launch)} demo={false} />;
}

function Sample(props: BodyProps) {
  return <Pot {...props} b={useSampleBigRed(props.launch, props.setAsideBps)} demo />;
}

export function BigRedBody({ demo, ...props }: BodyProps & { demo: boolean }) {
  return demo ? <Sample {...props} /> : <Real {...props} />;
}
