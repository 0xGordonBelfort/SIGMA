"use client";

// The create page's drawers: what a contract, a pre-launch and an opening time
// can be set to, each in the dashboard's own drawer and with its own controls.
//
// Nothing here is sent anywhere: the page keeps what is set until the launch is
// slid through (launchpad/phone/LaunchDrawer). So these close with a plain
// "Done", not with a slide.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Globe, Hash, Loader2, Wallet } from "lucide-react";
import { BuybackBar } from "@/components/rewards/phone/BuybackBar";
import { Day, windowWords } from "@/components/rewards/phone/Day";
import { Lead, Pane } from "@/components/rewards/phone/DrawerParts";
import { PersonSearch, PersonSheet, type Picked } from "@/components/rewards/phone/PersonSheet";
import c from "@/components/rewards/phone/controls.module.css";
import r from "@/components/rewards/phone/rewards.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { countCompact, usdCompact } from "@/components/token/phone/phoneTokenMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { TargetField } from "@/components/token/phone/TargetField";
import { readTarget } from "@/components/token/phone/targetPick";
import { XLogo } from "@/components/icons/XLogo";
import { Avatar } from "@/components/ui/Avatar";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { feeLabel, goldHourTradeFeeLabelFor, tradeFeeLabelFor } from "@/lib/launchpad/fees";
import { utcHourLabel } from "@/components/launchpad/GoldHourPicker";
import { inspectHashtag } from "@/lib/marketing/hashtag";
import { largeTierLineUsd } from "@/lib/solana/dexPoolDecode";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { cn } from "@/lib/utils";
import {
  MARKETING_WINDOWS,
  SPLIT_STEP_BPS,
  TOKENS_PER_PERCENT,
  WALLETS_PER_PERCENT,
  creatorLegBps,
  type Chain,
  type ContractId,
  type CreateConsoleState,
} from "../CreateConsole";
import s from "./create.module.css";

export type Form = CreateConsoleState;

/** What can be opened on the page. */
export type Drawer = "split" | "hour" | "bigred" | "tax" | "prelaunch" | "opens" | "links" | "royalty";

/** An account by its @handle, or a wallet pasted in (`avatarUrl` undefined). */
export interface Team {
  name: string;
  avatarUrl?: string | null;
}

/** What the phone's own page keeps beside the shared form. */
export interface Extra {
  /** Bagwork's tax on every move, in bps. */
  taxBps: number;
  setTaxBps: (bps: number) => void;
  /** Who the team's share goes to, as picked: its wallet is the form's. */
  team: Team | null;
  setTeam: (team: Team | null) => void;
  /** Who may be on the pre-launch list. */
  listMode: "OPEN" | "WHITELIST";
  setListMode: (mode: "OPEN" | "WHITELIST") => void;
}

export const feeChain = (chain: Chain | null) => (chain === "ROBINHOOD" ? "robinhood" : "solana") as "robinhood" | "solana";

/** "0.40%", from bps, in the fee table's own words. */
export const pct = (bps: number): string => feeLabel(bps);

/** "Right away", "In 6h", "In 2d 4h". */
export function opensIn(hours: number): string {
  if (hours <= 0) return "Right away";
  if (hours < 48) return `In ${hours}h`;
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return h === 0 ? `In ${d}d` : `In ${d}d ${h}h`;
}

/** "Fri 4:15 AM": when that is on the reader's own clock. */
function clockWords(hours: number): string {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(Date.now() + hours * 3_600_000)).replace(/[\u2009\u202f\u00a0]/g, " ");
}

function Done({ onClose, label = "Done", ready = true }: { onClose: () => void; label?: string; ready?: boolean }) {
  return (
    <button type="button" className={s.done} disabled={!ready} onClick={onClose}>
      {label}
    </button>
  );
}

/** One figure on its own bar: a name, what it stands at, and the bar. */
function Slider({ dot, name, value, bar }: { dot?: string; name: string; value?: ReactNode; bar: ReactNode }) {
  return (
    <div className={s.slider}>
      <div className={s.sliderHead}>
        <span>
          {dot ? <i className={dot} aria-hidden="true" /> : null}
          {name}
        </span>
        {value ? <b>{value}</b> : null}
      </div>
      {bar}
    </div>
  );
}

/** One of a few, side by side. */
function Choice<K extends string>({ label, options, value, onPick }: { label: string; options: readonly { key: K; name: string }[]; value: K; onPick: (key: K) => void }) {
  return (
    <div className={c.choice} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={o.key === value} className={cn(c.choiceItem, o.key === value && c.choiceOn)} onClick={() => onPick(o.key)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

// ── The creator's fee, and who shares it ──────────────────────────────────

const SOLANA_WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_WALLET = /^0x[0-9a-fA-F]{40}$/;

function SplitDrawer({ form, extra, onClose }: { form: Form; extra: Extra; onClose: () => void }) {
  const chain = form.chain ?? "SOLANA";
  const leg = creatorLegBps(chain);
  const { split, setSplit, contract, teamWallet, setTeamWallet, teamCheck } = form;
  // Gold Standard is a share for the holders: it never slides to nothing.
  const least = contract === "gold" ? SPLIT_STEP_BPS : 0;
  const steps = leg / SPLIT_STEP_BPS;
  const slide = (which: "team" | "holders", place: number) => {
    const other = which === "team" ? split.holders : split.team;
    const bps = Math.max(which === "holders" ? least : 0, Math.min(leg - other, place * SPLIT_STEP_BPS));
    const next = which === "team" ? { team: bps, holders: split.holders } : { team: split.team, holders: bps };
    setSplit({ ...next, dev: leg - next.team - next.holders });
  };

  const [finding, setFinding] = useState(false);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const pick = async (p: Picked) => {
    setRefused(null);
    if ("wallet" in p) {
      setTeamWallet(p.wallet);
      extra.setTeam({ name: shortWallet(p.wallet) });
      setFinding(false);
      return;
    }
    setAsking(true);
    try {
      const res = await fetch(`/api/launchpad/referral/check?handle=${encodeURIComponent(p.username)}&chain=${feeChain(chain)}`, { cache: "no-store", credentials: "same-origin" });
      const said = (await res.json().catch(() => null)) as { ok?: boolean; wallet?: string; message?: string } | null;
      if (!said?.ok || !said.wallet) {
        setRefused(said?.message ?? "Couldn't find that account's wallet. Try again.");
        return;
      }
      setTeamWallet(said.wallet);
      extra.setTeam({ name: `@${p.username}`, avatarUrl: p.avatarUrl });
      setFinding(false);
    } catch {
      setRefused("No connection. Try again.");
    } finally {
      setAsking(false);
    }
  };
  // The search stands over the drawer, and its close is the search's first.
  const close = () => (finding ? setFinding(false) : onClose());

  const parts = [
    { key: "you", bps: split.dev, color: r.creator },
    { key: "team", bps: split.team, color: r.referral },
    { key: "holders", bps: split.holders, color: r.holders },
  ];
  const checking = teamCheck?.status === "checking";
  return (
    <ChartSheet title="Fee split" onClose={close} wide>
      <Lead name="You keep" figure={pct(split.dev)}>
        <p className={c.sub}>of every trade</p>
      </Lead>
      <div className={r.splitBar} aria-hidden="true">
        {parts
          .filter((p) => p.bps > 0)
          .map((p) => (
            <span key={p.key} className={p.color} style={{ flexGrow: p.bps }} />
          ))}
      </div>
      <Slider
        dot={r.holders}
        name="Holders"
        value={pct(split.holders)}
        bar={<SlideBar label="Holders" count={steps + 1} index={split.holders / SPLIT_STEP_BPS} valueText={pct(split.holders)} onChange={(i) => slide("holders", i)} />}
      />
      <Slider
        dot={r.referral}
        name="Team wallet"
        value={pct(split.team)}
        bar={<SlideBar label="Team wallet" count={steps + 1} index={split.team / SPLIT_STEP_BPS} valueText={pct(split.team)} onChange={(i) => slide("team", i)} />}
      />
      {/* Always here, greyed out until the team has a share: a drawer that grew
          as the bar was touched would put this under the thumb. */}
      {teamWallet && extra.team ? (
        <div className={s.person}>
          {extra.team.avatarUrl === undefined ? (
            <span className={c.wallet}>
              <Wallet size={19} aria-hidden="true" />
            </span>
          ) : (
            <Avatar src={extra.team.avatarUrl} alt={extra.team.name.replace(/^@/, "")} size={42} />
          )}
          <span className={s.personWords}>
            <span className={s.personName}>{extra.team.name}</span>
            <span className={cn(s.personUnder, teamCheck?.status === "refused" && c.bad)}>
              {checking ? "Checking…" : teamCheck?.status === "refused" ? (teamCheck.message ?? shortWallet(teamWallet)) : shortWallet(teamWallet)}
            </span>
          </span>
          {checking ? <Loader2 size={16} className="animate-spin text-[#8b938b]" aria-label="Checking" /> : null}
          <button type="button" className={c.word} onClick={() => setFinding(true)}>
            Change
          </button>
        </div>
      ) : (
        <PersonSearch ready={split.team > 0} onOpen={() => setFinding(true)} />
      )}
      <Done onClose={onClose} />
      {finding ? (
        <PersonSheet
          title="Team wallet"
          isWallet={(text) => (chain === "ROBINHOOD" ? EVM_WALLET : SOLANA_WALLET).test(text)}
          isOn={(p) => ("wallet" in p ? p.wallet === teamWallet : extra.team?.name === `@${p.username}`)}
          busy={asking}
          said={refused}
          onPick={(p) => void pick(p)}
          onClose={() => setFinding(false)}
        />
      ) : null}
    </ChartSheet>
  );
}

// ── The hour the holders' share is let go ─────────────────────────────────

function HourDrawer({ form, onClose }: { form: Form; onClose: () => void }) {
  const chain = feeChain(form.chain);
  const split = { teamBps: form.split.team, devBps: form.split.dev, holdersBps: form.split.holders };
  return (
    <ChartSheet title="Golden hour" onClose={onClose} wide>
      <Lead name="Every day" figure={windowWords(form.goldHourUtc)}>
        <p className={c.sub}>{utcHourLabel(form.goldHourUtc)}</p>
      </Lead>
      <Day was={null} on={form.goldHourUtc} onPick={form.setGoldHourUtc} />
      <div className={c.panes}>
        <Pane name="Fee in the hour" figure={goldHourTradeFeeLabelFor(chain, split)} tone={c.warn} />
        <Pane name="Rest of the day" figure={tradeFeeLabelFor(chain)} />
      </div>
      <Done onClose={onClose} />
    </ChartSheet>
  );
}

// ── Big Red ───────────────────────────────────────────────────────────────

/** A new token's market cap is written in thousands, so that is what a bare
 *  figure typed for its target counts in: "500" is $500K. */
const NEW_CAP = 5_000;
const EACH = NEW_CAP / 1e9;

/** What Big Red's target still wants, in the drawer's few words. */
export function bigRedWants(form: Form, solUsd: number | null): string | null {
  if (form.contract !== "bigred" || form.bigRed.mode === "MANUAL") return null;
  const cap = Number(form.bigRed.targetMcap);
  if (!(cap > 0)) return "Set Big Red's market cap";
  // Over the line a pool is large from, Solana's own never fires by itself.
  const line = form.chain === "SOLANA" ? largeTierLineUsd(solUsd ?? 0) : 0;
  return line > 0 && cap > line ? `Big Red fires under ${usdCompact(line)}` : null;
}

function BigRedDrawer({ form, onClose }: { form: Form; onClose: () => void }) {
  const { bigRed, setBigRed } = form;
  const { price } = useSolUsd();
  const auto = bigRed.mode === "TARGET_MCAP";
  const cap = Number(bigRed.targetMcap) > 0 ? Number(bigRed.targetMcap) : null;
  const wants = bigRedWants(form, price);
  return (
    <ChartSheet title="Big Red" onClose={onClose} wide>
      <Lead name="Goes in the pot" figure={pct(creatorLegBps(form.chain ?? "SOLANA"))}>
        <p className={c.sub}>of every trade, your whole creator fee</p>
      </Lead>
      <BuybackBar buyback={bigRed.buybackBps / 100} onPick={(share) => setBigRed({ ...bigRed, buybackBps: share * 100 })} />
      <Choice
        label="How it fires"
        value={bigRed.mode}
        options={[
          { key: "TARGET_MCAP", name: "Automatic" },
          { key: "MANUAL", name: "Manual" },
        ]}
        onPick={(mode) => setBigRed({ ...bigRed, mode })}
      />
      {auto ? (
        <TargetField
          label="Fires once at"
          read={readTarget({ priceNow: EACH, capNow: NEW_CAP, set: cap === null ? null : cap / 1e9, unit: "mc" })}
          priceNow={EACH}
          capNow={NEW_CAP}
          onTarget={(priceUsd) => setBigRed({ ...bigRed, targetMcap: priceUsd === null ? "" : String(Math.round(priceUsd * 1e9)) })}
        />
      ) : null}
      <Done onClose={onClose} ready={wants === null} label={wants === null ? "Done" : cap === null ? "Pick a market cap" : wants.replace("Big Red fires", "Pick one")} />
    </ChartSheet>
  );
}

// ── Bagwork's tax ─────────────────────────────────────────────────────────

/** The most the contract takes: 3%, in tenths. */
const TAX_MOST = 300;
const TAX_STEP = 10;

function TaxDrawer({ extra, onClose }: { extra: Extra; onClose: () => void }) {
  return (
    <ChartSheet title="Bagwork" onClose={onClose} wide>
      <Lead name="Tax on every move" figure={taxWords(extra.taxBps)}>
        <p className={c.sub}>{extra.taxBps > 0 ? "goes to the holders" : "nothing goes to the holders"}</p>
      </Lead>
      <SlideBar
        label="Tax"
        count={TAX_MOST / TAX_STEP + 1}
        index={extra.taxBps / TAX_STEP}
        valueText={taxWords(extra.taxBps)}
        ticks={[10, 20]}
        onChange={(i) => extra.setTaxBps(i * TAX_STEP)}
      />
      <div className={c.panes}>
        <Pane name="Most a wallet sells" figure="20%" under="of its bag a day" />
        <Pane name="Keeps earning" figure="Under 5%" under="sold in a day" />
      </div>
      <Done onClose={onClose} />
    </ChartSheet>
  );
}

export const taxWords = (bps: number): string => `${Number((bps / 100).toFixed(1))}%`;

// ── The pre-launch list ───────────────────────────────────────────────────

type TagSays = { tag: string; free: boolean; why: string | null } | null;

/** Is this hashtag free? Asked once the box has rested. */
function useTagCheck(ticker: string, typed: string): { busy: boolean; says: TagSays; wrong: string | null } {
  const read = useMemo(() => (typed.trim() ? inspectHashtag(typed) : null), [typed]);
  const tag = read?.ok ? read.tag : null;
  const [says, setSays] = useState<TagSays>(null);
  useEffect(() => {
    if (!tag) return;
    let live = true;
    const id = window.setTimeout(() => {
      const q = new URLSearchParams({ ticker: ticker.trim().toUpperCase() || "TOKEN", tag });
      fetch(`/api/marketing/hashtag/check?${q.toString()}`, { cache: "no-store", credentials: "same-origin" })
        .then(async (res) => {
          const body = (await res.json().catch(() => null)) as { available?: boolean; reason?: string } | null;
          if (!live) return;
          // What could not be asked is never called taken: it is asked again as it launches.
          setSays({ tag, free: body?.available !== false, why: body?.available === false ? (body.reason ?? "That hashtag is taken") : null });
        })
        .catch(() => {
          if (live) setSays({ tag, free: true, why: null });
        });
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [tag, ticker]);
  const mine = says && says.tag === tag ? says : null;
  return { busy: tag !== null && mine === null, says: mine, wrong: read && !read.ok ? "Letters, numbers and _ only" : null };
}

function PreLaunchDrawer({ form, extra, onClose }: { form: Form; extra: Extra; onClose: () => void }) {
  const { mktPct, setMktPct, mktWindow, setMktWindow, hashtag, setHashtag, marketingOn, setMarketingOn } = form;
  const tag = useTagCheck(form.symbol, hashtag);
  const box = useRef<HTMLInputElement>(null);
  const extraTokens = mktPct * TOKENS_PER_PERCENT;
  const ticker = form.symbol.trim().toUpperCase();
  const wrong = tag.wrong ?? tag.says?.why ?? null;
  const ready = hashtag.trim() !== "" && wrong === null;
  return (
    <ChartSheet title="Pre-launch" onClose={onClose} wide>
      <Lead name="Extra supply for your list" figure={`${mktPct}%`}>
        <p className={c.sub}>
          {countCompact(extraTokens)} {ticker ? `$${ticker}` : "tokens"} on top
        </p>
      </Lead>
      <SlideBar label="Extra supply" count={20} index={mktPct - 1} valueText={`${mktPct}%`} ticks={[4, 9, 14]} onChange={(i) => setMktPct(i + 1)} />
      <Choice
        label="Who can join"
        value={extra.listMode}
        options={[
          { key: "OPEN", name: "Open" },
          { key: "WHITELIST", name: "Whitelist" },
        ]}
        onPick={extra.setListMode}
      />
      <div>
        <label className={s.field}>
          <Hash size={17} strokeWidth={2.4} aria-hidden="true" />
          <input
            ref={box}
            type="text"
            inputMode="text"
            enterKeyHint="done"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={51}
            aria-label="Hashtag"
            placeholder={ticker ? ticker.toLowerCase() : "yourhashtag"}
            value={hashtag.replace(/^#/, "")}
            onChange={(e) => setHashtag(e.target.value.replace(/^#+/, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          {tag.busy ? <Loader2 size={16} className="flex-none animate-spin" aria-label="Checking" /> : null}
        </label>
        {wrong ? (
          <p role="status" className={s.wrong}>
            {wrong}
          </p>
        ) : null}
      </div>
      <Slider
        name="Runs for"
        bar={
          <div className={s.windows} role="radiogroup" aria-label="Runs for">
            {MARKETING_WINDOWS.map((w, i) => (
              <button key={w.hours} type="button" role="radio" aria-checked={i === mktWindow} className={cn(c.choiceItem, i === mktWindow && c.choiceOn)} onClick={() => setMktWindow(i)}>
                {w.label}
              </button>
            ))}
          </div>
        }
      />
      <div className={c.panes}>
        <Pane name="Wallets needed" figure={mktPct * WALLETS_PER_PERCENT} />
        <Pane name="If it falls short" figure="Burns" />
      </div>
      <Done
        label={marketingOn ? "Done" : "Add it"}
        ready={ready || (marketingOn && hashtag.trim() === "")}
        onClose={() => {
          if (ready) setMarketingOn(true);
          onClose();
        }}
      />
      {marketingOn ? (
        <button
          type="button"
          className={s.drop}
          onClick={() => {
            setMarketingOn(false);
            onClose();
          }}
        >
          Remove it
        </button>
      ) : null}
    </ChartSheet>
  );
}

// ── When it opens ─────────────────────────────────────────────────────────

function OpensDrawer({ form, onClose }: { form: Form; onClose: () => void }) {
  const { launchHours, setLaunchHours, marketingOn } = form;
  return (
    <ChartSheet title="Trading opens" onClose={onClose} wide>
      <Lead name="After you launch" figure={opensIn(launchHours)}>
        <p className={c.sub}>{launchHours > 0 ? clockWords(launchHours) : "Anyone can trade it at once"}</p>
      </Lead>
      {/* With a pre-launch it is a day, no less and (on the chain today) no more. */}
      {marketingOn ? null : (
        <SlideBar label="Trading opens" count={25} index={launchHours} valueText={opensIn(launchHours)} ticks={[6, 12, 18]} onChange={setLaunchHours} />
      )}
      <Done onClose={onClose} />
    </ChartSheet>
  );
}

// ── Where else it is ──────────────────────────────────────────────────────

function LinksDrawer({ form, onClose }: { form: Form; onClose: () => void }) {
  const { socials, setSocials, socialsCheck } = form;
  const line = (which: "website" | "x", mark: ReactNode, name: string, placeholder: string) => (
    <div>
      <label className={s.field}>
        {mark}
        <input
          type="text"
          inputMode={which === "website" ? "url" : "text"}
          enterKeyHint="done"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          aria-label={name}
          placeholder={placeholder}
          value={socials[which]}
          onChange={(e) => setSocials({ ...socials, [which]: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </label>
      {socialsCheck[which] ? (
        <p role="status" className={s.wrong}>
          {socialsCheck[which]}
        </p>
      ) : null}
    </div>
  );
  return (
    <ChartSheet title="Links" onClose={onClose} wide>
      {line("website", <Globe size={18} strokeWidth={2} aria-hidden="true" />, "Website", "yoursite.com")}
      {line("x", <XLogo size={16} />, "X", "@handle")}
      <Done onClose={onClose} ready={form.socialsOk} />
    </ChartSheet>
  );
}

// ── A collection's royalty ────────────────────────────────────────────────

const ROYALTY_MOST = 500;
const ROYALTY_STEP = 10;

function RoyaltyDrawer({ form, onClose }: { form: Form; onClose: () => void }) {
  const words = taxWords(form.royaltyBps);
  return (
    <ChartSheet title="Royalty" onClose={onClose} wide>
      <Lead name="You earn" figure={words}>
        <p className={c.sub}>of every resale</p>
      </Lead>
      <SlideBar
        label="Royalty"
        count={ROYALTY_MOST / ROYALTY_STEP + 1}
        index={Math.round(form.royaltyBps / ROYALTY_STEP)}
        valueText={words}
        ticks={[10, 20, 30, 40]}
        onChange={(i) => form.setRoyaltyBps(i * ROYALTY_STEP)}
      />
      <Done onClose={onClose} />
    </ChartSheet>
  );
}

export function CreateDrawer({ open, form, extra, onClose }: { open: Drawer; form: Form; extra: Extra; onClose: () => void }) {
  switch (open) {
    case "split":
      return <SplitDrawer form={form} extra={extra} onClose={onClose} />;
    case "hour":
      return <HourDrawer form={form} onClose={onClose} />;
    case "bigred":
      return <BigRedDrawer form={form} onClose={onClose} />;
    case "tax":
      return <TaxDrawer extra={extra} onClose={onClose} />;
    case "prelaunch":
      return <PreLaunchDrawer form={form} extra={extra} onClose={onClose} />;
    case "opens":
      return <OpensDrawer form={form} onClose={onClose} />;
    case "links":
      return <LinksDrawer form={form} onClose={onClose} />;
    case "royalty":
      return <RoyaltyDrawer form={form} onClose={onClose} />;
  }
}

/** What each contract is set by, in the order the page shows it. */
export function settingsOf(contract: ContractId | null, holders: number): readonly Drawer[] {
  if (contract === null) return [];
  if (contract === "bigred") return ["bigred"];
  // Bagwork pays its holders out of its own tax; its creator's fee is whole.
  if (contract === "bagwork") return ["tax"];
  // The hour is the one the holders' share is let go in: none without a share.
  return holders > 0 ? ["split", "hour"] : ["split"];
}
