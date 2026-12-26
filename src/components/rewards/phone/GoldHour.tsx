"use client";

// The Golden hour's drawer: the one hour of every day in which the holders'
// share of the fee is not charged, set by sliding along the day.
//
// What the chain holds, who may move the hour and what a save signs are
// useGoldHour's (dashboard/DashboardPanels.tsx), the engine under the desktop's
// own panel. This file only draws.
//
// TWO CLOCKS. The chain keeps the hour in UTC; a creator thinks in their own.
// The day is laid out in the reader's own hours, and the UTC hour stands under
// the figure. (GoldHourPicker, on the create form, shows both for the same
// reason.)

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Lock } from "lucide-react";
import { useGoldHour } from "@/components/dashboard/DashboardPanels";
import { GOLD_HOURS_UTC, isGoldHourUtc, localHourLabel, utcHourLabel } from "@/components/launchpad/GoldHourPicker";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { countCompact, usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { hasGoldHour, isGoldHour, secondsUntilGoldHour } from "@/lib/gold/encode";
import { splitFromFeatures } from "@/lib/launchpad/badges";
import { tierCreatorLegWaivedFeeLabel, tierGoldHourTradeFeeLabel, tierTradeFeeLabel, type FeeTier } from "@/lib/launchpad/fees";
import { useLaunchFeeTier } from "@/lib/launchpad/useLaunchFeeTier";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { cn } from "@/lib/utils";
import { Foot, Lead, Pane, untilWords, useTick, type Other, type Said, type Slide } from "./DrawerParts";
import c from "./controls.module.css";

/** Where a UTC hour starts on the reader's own clock, in minutes of the day. */
function startsAt(hourUtc: number): number {
  const now = new Date();
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  return at.getHours() * 60 + at.getMinutes();
}

/** "1:00 – 2:00 PM", on the reader's own clock. The range comes with thin
 *  spaces, too thin at this size. */
function windowWords(hourUtc: number): string {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  const range = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).formatRange(from, new Date(from.getTime() + 3_600_000));
  return range.replace(/[\u2009\u202f\u00a0]/g, " ");
}

/** The day: a mark for each hour, the chosen one gold. A finger anywhere on it
 *  takes the gold there, and it follows the finger; the arrow keys step it. */
function Day({ was, on, onPick }: { was: number | null; on: number | null; onPick: ((hourUtc: number) => void) | null }) {
  // A zone half an hour off the hour starts its day inside a UTC hour, so the
  // hours stand in the order they come up on the reader's own clock.
  const order = useMemo(() => [...GOLD_HOURS_UTC].sort((a, b) => startsAt(a) - startsAt(b)), []);
  const bar = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const at = on === null ? -1 : order.indexOf(on);
  const go = (place: number) => {
    const next = order[Math.max(0, Math.min(23, place))];
    if (onPick && next !== undefined && next !== on) onPick(next);
  };
  const under = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect();
    if (box && box.width > 0) go(Math.floor(((clientX - box.left) / box.width) * 24));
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
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : null;
    const to = step !== null ? at + step : e.key === "Home" ? 0 : e.key === "End" ? 23 : null;
    if (to === null) return;
    e.preventDefault();
    go(to);
  };
  return (
    <div>
      <div
        ref={bar}
        role="slider"
        tabIndex={onPick ? 0 : -1}
        aria-label="Golden hour"
        aria-disabled={onPick ? undefined : true}
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={Math.max(0, at)}
        aria-valuetext={on === null ? "No hour" : windowWords(on)}
        className={cn(c.day, !onPick && c.dayStill)}
        onPointerDown={onPick ? down : undefined}
        onPointerMove={(e) => held && under(e.clientX)}
        onPointerUp={() => setHeld(false)}
        onPointerCancel={() => setHeld(false)}
        onKeyDown={onPick ? key : undefined}
      >
        {order.map((h) => (
          <span key={h} className={c.slot} aria-hidden="true">
            <i className={cn(h === on ? c.slotOn : h === was && c.slotWas)} />
          </span>
        ))}
      </div>
      <div className={c.axis} aria-hidden="true">
        {[0, 6, 12, 18].map((place) => (
          <span key={place}>{localHourLabel(order[place]!).replace(":00", "")}</span>
        ))}
      </div>
    </div>
  );
}

interface FaceProps {
  /** The hour the coin has; null while it has none. */
  was: number | null;
  /** The hour picked here; null when nothing is. */
  on: number | null;
  /** Null once the hour can no longer be moved. */
  onPick: ((hourUtc: number) => void) | null;
  inHour: string;
  outside: string;
  paid: { name: string; usd: number | null };
  /** On Solana a holder signs up before they earn; on Robinhood Chain holding
   *  is enough. */
  earning: { name: string; n: number | null };
  waitingUsd: number | null;
  slide: Slide;
  said: Said | null;
  other?: Other | null;
}

function Face({ was, on, onPick, inHour, outside, paid, earning, waitingUsd, slide, said, other }: FaceProps) {
  useTick(15_000);
  const now = Math.floor(Date.now() / 1000);
  const moved = on !== was;
  const live = !moved && on !== null && isGoldHour(now, on);
  return (
    <>
      <Lead name="Every day" figure={on === null ? "No hour yet" : windowWords(on)}>
        <p className={c.sub}>
          {on === null ? (
            onPick ? "Pick one on the day below" : "The fee is the same all day"
          ) : live ? (
            <span className={c.good}>Live now, {untilWords((3_600 - (now % 3_600)) * 1000)} left</span>
          ) : (
            <>
              {utcHourLabel(on)} · {moved && was !== null ? `now ${localHourLabel(was)}` : `starts in ${untilWords(secondsUntilGoldHour(now, on) * 1000)}`}
            </>
          )}
        </p>
      </Lead>
      <Day was={was} on={on} onPick={onPick} />
      <div className={c.panes}>
        <Pane name="Fee in the hour" figure={on === null ? "—" : inHour} tone={on === null ? undefined : c.warn} />
        <Pane name="Rest of the day" figure={outside} />
        <Pane name={paid.name} figure={usdCompact(paid.usd, 2)} />
        <Pane name={earning.name} figure={earning.n === null ? "—" : countCompact(earning.n)} />
      </div>
      {waitingUsd !== null && waitingUsd > 0 ? <p className={c.sub}>{usdFull(waitingUsd)} waits for the first holder to sign up</p> : null}
      {onPick === null ? (
        <p className={cn(c.sub, "justify-center")}>
          <Lock size={14} aria-hidden="true" /> Locked for good
        </p>
      ) : (
        <Foot said={said} slide={slide} other={other} />
      )}
    </>
  );
}

/** What a trade pays in the hour: the total without the holders' share, or
 *  without the creator's whole fee where all of it is let go. */
function feeInHour(launch: CreatorLaunchVM, tier: FeeTier, whole: boolean): string {
  const split = splitFromFeatures(launch.features);
  return split && !whole ? tierGoldHourTradeFeeLabel(tier, split) : tierCreatorLegWaivedFeeLabel(tier);
}

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

function LaunchHour({ launch }: { launch: CreatorLaunchVM }) {
  const g = useGoldHour(launch);
  const { price } = useNativeUsd(launch.chain);
  const failed = g.solana ? !g.configured || g.readError !== null : !g.evmClaims.available || g.evmGoldError !== null;
  if (failed) return <ReadAgain onAgain={() => g.setReadNonce((n) => n + 1)} />;
  if (g.solana ? g.snap === undefined : g.evmGold === undefined) return <WaitingRows rows={3} />;

  const inUsd = (raw: bigint | undefined, base: number) => (raw === undefined || price === null ? null : (Number(raw) / base) * price);
  // An hour the row remembers, for a coin the chain has not answered about.
  const kept = isGoldHourUtc(launch.goldHourUtc) ? launch.goldHourUtc : null;
  const was = g.hasChainRead ? (g.chainHasHour ? g.chainHour : null) : kept;
  const on = g.hasChainRead ? (g.noPick ? null : g.hour) : kept;
  const off = !g.hasChainRead
    ? "Can't be moved yet"
    : !g.signer
      ? "Connect your wallet to move it"
      : !g.isCreator
        ? `Connect ${short(g.chainCreator ?? "")} to move it`
        : g.noPick || !g.dirty
          ? was === null
            ? "Pick an hour"
            : "Pick another hour"
          : null;
  const lags = g.hasChainRead && g.isCreator && g.chainHour !== null && g.chainHasHour && g.mirroredHour !== g.chainHour;
  return (
    <Face
      was={was}
      on={on}
      onPick={
        g.hourLocked
          ? null
          : (h) => {
              g.setHour(h);
              g.setPickedFor(launch.mint);
            }
      }
      inHour={feeInHour(launch, g.tier, g.handedOver)}
      outside={tierTradeFeeLabel(g.tier)}
      paid={g.solana ? { name: "Holders earned", usd: inUsd(g.snap?.totalReflected, 1e9) } : { name: "On its way to them", usd: inUsd(g.evmGold?.freshWei, 1e18) }}
      earning={g.solana ? { name: "Signed up", n: g.snap?.config.holders ?? null } : { name: "Holders earning", n: launch.holderCount }}
      waitingUsd={g.solana ? inUsd(g.snap?.waiting, 1e9) : null}
      slide={{
        id: "hour",
        label: g.saving ? "Saving…" : (off ?? `Slide to save ${localHourLabel(g.hour)}`),
        ready: off === null && !g.syncing,
        busy: g.saving,
        go: () => void g.save(),
      }}
      said={g.saveNote ? { kind: g.saveNote.tone, text: g.saveNote.short ?? g.saveNote.text } : null}
      other={lags ? { label: g.syncing ? "Showing it…" : "Show it on your coin's page", ready: !g.syncing && !g.saving, go: () => void g.syncToSigma() } : null}
    />
  );
}

/** A sample launch's: it moves like a real one and sends nothing. */
function SampleHour({ launch }: { launch: CreatorLaunchVM }) {
  const tier = useLaunchFeeTier(null, launch.chain);
  const first = launch.goldHourUtc ?? null;
  const [was, setWas] = useState<number | null>(first !== null && hasGoldHour(first) ? first : null);
  const [on, setOn] = useState(was);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const save = async () => {
    if (on === null) return;
    setSaving(true);
    await new Promise((done) => setTimeout(done, 900));
    setWas(on);
    setSaving(false);
    setSaid({ kind: "ok", text: "Saved" });
  };
  const ready = on !== null && on !== was;
  return (
    <Face
      was={was}
      on={on}
      onPick={(h) => {
        setOn(h);
        setSaid(null);
      }}
      inHour={feeInHour(launch, tier, false)}
      outside={tierTradeFeeLabel(tier)}
      paid={{ name: "Holders earned", usd: launch.marketCapUsd * 0.0000214 }}
      earning={{ name: launch.chain === "solana" ? "Signed up" : "Holders earning", n: Math.round(launch.holderCount * 0.62) }}
      waitingUsd={null}
      slide={{
        id: "hour",
        label: saving ? "Saving…" : ready ? `Slide to save ${localHourLabel(on)}` : was === null ? "Pick an hour" : "Pick another hour",
        ready,
        busy: saving,
        go: () => void save(),
      }}
      said={said}
    />
  );
}

export function GoldBody({ launch, demo }: { launch: CreatorLaunchVM; demo: boolean }) {
  return demo ? <SampleHour launch={launch} /> : <LaunchHour launch={launch} />;
}
