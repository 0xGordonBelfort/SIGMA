"use client";

// The pre-launch drawer: who is in, who may be, and what they share.
//
// Founder, 2026-10-17: "Open and private are switchable from the dashboard at
// any time." … "Founder-curated skips both the threshold and the open-private
// toggle since it's a direct allocation." And on 2026-12-25: "make sure we have
// the WL function in there", then "whitelist and open should have a search bar
// to search for users to adds. Besides that I sign off they look great". So an
// Open list is added to as well as pruned, and this drawer is signed off: what
// it shows changes only when the founder asks.
//
// The list, its rules and its signatures are the engine under the desktop's own
// section (dashboard/PreLaunchCampaignSection.tsx): what may be removed, what
// may be added, what a save carries and why one is refused are decided there,
// for both. This file only draws, and says it in fewer words.
//
// NOTHING HERE IS SAVED BY A TAP (founder, 2026-12-25: "We should be using the
// slide buttons more. That way no one accidentally saves changes they don't
// want"): an X only marks somebody, on either list, and picking Open or
// Whitelist only shows what the slide would save.

import { useEffect, useMemo, useState, type MutableRefObject, type ReactNode } from "react";
import { Check, ChevronRight, Flame, Loader2, Wallet, X } from "lucide-react";
import { listApi } from "@/components/dashboard/ManagedListsSection";
import {
  campaignSteps,
  curatedPlan,
  curatedSteps,
  memberSteps,
  usePreLaunchList,
  useRegistration,
  type Notice,
  type PreLaunchSummary,
  type ReadList,
} from "@/components/dashboard/PreLaunchCampaignSection";
import { cardDate, fillWhen } from "@/components/token/phone/holderPosition";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { PANE } from "@/components/token/phone/TargetField";
import { Avatar } from "@/components/ui/Avatar";
import { SUPPLY_TOKENS_LABEL, asWhitelist, bpsPct, claimedFloorBps, looksLikeSolanaWallet, percentToBps, shortWallet, windowLabel } from "@/lib/dashboard/preLaunch";
import type { CreatorLaunchVM, PreLaunchDetailVM, PreLaunchRowVM } from "@/lib/dashboard/types";
import { CLAIM_GRACE_SECS } from "@/lib/marketing/constants";
import { displayHashtag } from "@/lib/marketing/hashtag";
import { cn } from "@/lib/utils";
import { Foot, Lead, Pane, untilWords, useTick, type Other, type Said, type Slide } from "./DrawerParts";
import { PersonSearch, PersonSheet, type Picked } from "./PersonSheet";
import c from "./controls.module.css";

/** What the drawer's own close asks first: true when it only closed something
 *  standing over the drawer. */
export type Back = MutableRefObject<(() => boolean) | null>;

const SUPPLY = Number(SUPPLY_TOKENS_LABEL.replace(/,/g, ""));
/** "50M GOAT": a share of supply in tokens. */
const tokens = (bps: number, ticker: string) => `${countCompact((SUPPLY * bps) / 10_000)} ${ticker}`;

type Drawn = ReadList & Pick<ReturnType<typeof usePreLaunchList>, "busy" | "notice" | "frozen" | "nowMs">;

/** What a press came back with, in the drawer's few words; nothing where the
 *  drawer already shows it. */
function saidOf(n: Notice, why: string | null): Said | null {
  if (!n || n.short === null || (n.kind === "info" && why)) return null;
  return { kind: n.kind, text: n.short ?? n.text };
}

/** Why the founder can't sign now, short enough for the button. */
function whyNot(list: Drawn): string | null {
  if (!list.signBlock) return null;
  const founder = list.detail.campaign.founderWallet;
  return list.frozen ? "Closed" : founder ? `Connect ${shortWallet(founder)} to save` : "Can't be saved yet";
}

/* ── the head: how far it is, and what happens at the end ── */

function Pips({ n, of, met }: { n: number; of: number; met: boolean }) {
  const inside = Math.min(n, of);
  if (of > 40) {
    return (
      <div className={c.fill} aria-hidden="true">
        <i className={cn(met && c.pipMet)} style={{ width: `${met ? 100 : (inside / of) * 100}%` }} />
      </div>
    );
  }
  return (
    <div className={c.pips} aria-hidden="true">
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={cn(met ? c.pipMet : i < inside && c.pipIn)} />
      ))}
    </div>
  );
}

/** What becomes of the allocation, in one line. O11: both ends burn (an unmet
 *  one whole, a met one what nobody claimed); burnStatus has the long form. */
function Fate({ d, nowMs }: { d: PreLaunchDetailVM["campaign"]; nowMs: number }) {
  if (d.settled === null || d.thresholdMet === null || !d.claimEnd) return null;
  const end = Date.parse(d.claimEnd);
  const graceEnd = end + CLAIM_GRACE_SECS * 1000;
  let words: string;
  let warn = false;
  if (d.settled) words = d.thresholdMet ? "Done. What nobody claimed was burned" : "Burned. The extra supply is gone";
  else if (d.thresholdMet) words = nowMs < graceEnd ? `Claims end ${cardDate(graceEnd)}, then the rest burns` : "Claims are over. The rest burns now";
  else {
    warn = true;
    words =
      d.mode === "CURATED"
        ? nowMs >= end
          ? "Never published, so all of it burns"
          : `All of it burns in ${untilWords(end - nowMs)} unless you publish`
        : nowMs >= end
          ? `It closed under ${d.thresholdWallets}, so all of it burns`
          : // Only a count taken before the close is counted (one a day).
            `Under ${d.thresholdWallets} at the last count, all of it burns`;
  }
  return (
    <p className={cn(c.sub, warn && c.warn)}>
      {d.thresholdMet && !d.settled ? <Check size={15} strokeWidth={2.6} className={c.good} aria-hidden="true" /> : <Flame size={15} aria-hidden="true" />}
      {words}
    </p>
  );
}

function Facts({ d, ticker, nowMs }: { d: PreLaunchDetailVM["campaign"]; ticker: string; nowMs: number }) {
  const end = d.claimEnd ? Date.parse(d.claimEnd) : null;
  return (
    <div className={c.panes}>
      <Pane name="Extra supply" figure={bpsPct(d.allocationBps)} under={tokens(d.allocationBps, ticker)} />
      {end === null ? (
        <Pane name="Runs for" figure={windowLabel(d.windowSeconds)} />
      ) : end > nowMs ? (
        <Pane name="Closes in" figure={untilWords(end - nowMs)} under={fillWhen(end)} />
      ) : (
        <Pane name="Closed" figure={cardDate(end)} />
      )}
    </div>
  );
}

/* ── one person ── */

function Who({ row }: { row: Pick<PreLaunchRowVM, "username" | "avatarUrl"> }) {
  return row.username ? (
    <Avatar src={row.avatarUrl} alt={row.username} size={42} />
  ) : (
    <span className={c.wallet}>
      <Wallet size={19} aria-hidden="true" />
    </span>
  );
}

/** Off the list: taken off by the founder, saved or not yet. */
const isOut = (r: PreLaunchRowVM) => r.desired === "REMOVED" || (r.desired === null && r.onchain === "REMOVED");

const nameOf = (r: Pick<PreLaunchRowVM, "username" | "wallet">) => (r.username ? `@${r.username}` : shortWallet(r.wallet));

const FIRST = 20;
const MORE = 60;

/** A long list, a screen or so at a time. */
function useSome<T>(rows: readonly T[]) {
  const [many, setMany] = useState(FIRST);
  return {
    some: rows.slice(0, many),
    more:
      rows.length > many ? (
        <button type="button" className={cn(c.other, "mb-0")} onClick={() => setMany((n) => n + MORE)}>
          Show more
        </button>
      ) : null,
  };
}

function ListHead({ count }: { count: number }) {
  return (
    <div className={c.listHead}>
      <h3 className={c.listTitle}>
        Wallets<span>{count > 0 ? count.toLocaleString("en-US") : ""}</span>
      </h3>
    </div>
  );
}

/** The search is open: the drawer's close closes it first. */
function useAdding(back: Back) {
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!adding) return;
    back.current = () => {
      setAdding(false);
      return true;
    };
    return () => {
      back.current = null;
    };
  }, [adding, back]);
  return [adding, setAdding] as const;
}

/* ── Open and Whitelist: a list that wallets earn their way onto ── */

function Farmed({ launch, list: read, back }: { launch: CreatorLaunchVM; list: Drawn; back: Back }) {
  // Whitelist is picked and not slid yet: the list as it would start, saved
  // nowhere.
  const [toList, setToList] = useState(false);
  const { mode: saved } = read.detail.campaign;
  const starting = toList && saved === "OPEN";
  useEffect(() => {
    if (saved === "WHITELIST") setToList(false);
  }, [saved]);
  const detail = useMemo(() => (starting ? asWhitelist(read.detail) : read.detail), [starting, read.detail]);
  const list: Drawn = { ...read, detail };
  const { api, busy, notice, run, signMembers, frozen, signBlock, nowMs } = list;
  const d = detail.campaign;
  const steps = campaignSteps(list);
  const { stageOnly } = memberSteps(list);
  const [adding, setAdding] = useAdding(back);
  // Whitelist to Open is asked twice: everybody can earn again after it.
  const [toOpen, setToOpen] = useState(false);
  const whitelist = steps.intent === "WHITELIST";
  const chosen = whitelist && !toOpen ? "WHITELIST" : "OPEN";
  const still = busy !== null || frozen;
  const why = whyNot(list);
  const { some, more } = useSome(detail.rows);
  const n = d.wouldBeLeaves;
  const met = d.thresholdMet === true;
  const changes = steps.pending.writes.length;

  const pick = (mode: "OPEN" | "WHITELIST") => {
    if (mode === chosen) return;
    if (mode === "WHITELIST") {
      if (whitelist) setToOpen(false);
      // The chain runs one already: this only agrees with it again.
      else if (steps.enforced === "WHITELIST") void steps.keepIntent("WHITELIST");
      else setToList(true);
    } else if (starting) setToList(false);
    else setToOpen(true);
  };

  const foot = ((): { slide: Slide; other?: Other } | null => {
    if (frozen) return null;
    const switching = busy === "switch";
    // Waiting for something else to come back.
    const free = busy === null;
    if (toOpen && whitelist) {
      const signs = steps.enforced === "WHITELIST";
      return {
        slide: {
          id: "open",
          label: switching ? "Opening…" : signs && why ? why : "Slide to open to all",
          ready: free && (!signs || !signBlock),
          busy: switching,
          go: () => void steps.switchToOpen().then(() => setToOpen(false)),
        },
        other: { label: "Keep the whitelist", ready: free, go: () => setToOpen(false) },
      };
    }
    if (whitelist && steps.enforced === "OPEN") {
      return {
        slide: {
          id: "whitelist",
          label: switching ? "Turning it on…" : steps.approvable === 0 ? "Add a wallet to turn it on" : (why ?? "Slide to turn it on"),
          ready: free && steps.approvable > 0 && !signBlock,
          busy: switching,
          go: () => void (starting ? steps.startAndSwitchToWhitelist() : steps.switchChainTo("WHITELIST")),
        },
        other: { label: "Keep it open", ready: free, go: () => (starting ? setToList(false) : void steps.keepIntent("OPEN")) },
      };
    }
    if (steps.intent === "OPEN" && steps.enforced === "WHITELIST") {
      return {
        slide: { id: "open", label: switching ? "Opening…" : (why ?? "Slide to open to all"), ready: free && !signBlock, busy: switching, go: () => void steps.switchChainTo("OPEN") },
        other: { label: "Keep the whitelist", ready: free, go: () => void steps.keepIntent("WHITELIST") },
      };
    }
    if (changes === 0) return null;
    return {
      slide: {
        id: "save",
        label: busy === "save" ? "Saving…" : (why ?? `Slide to save ${changes} ${changes === 1 ? "change" : "changes"}`),
        ready: free && !signBlock,
        busy: busy === "save",
        go: () => void run("save", () => signMembers(steps.pending.writes)),
      },
    };
  })();

  // While it is Open whoever has earned is on it already.
  const isOn = (p: Picked) => detail.rows.some((r) => (whitelist ? r.desired === "APPROVED" : !isOut(r)) && ("wallet" in p ? r.wallet === p.wallet : r.userId === p.userId));
  const waiting = new Set(steps.pending.writes.map((w) => w.wallet));
  const add = (p: Picked) =>
    void stageOnly("add", () => ("wallet" in p ? api.add({ wallet: p.wallet }) : api.add({ userId: p.userId }, { username: p.username, avatarUrl: p.avatarUrl })));
  // An earlier "Saved" says nothing about a choice that is not.
  const said = starting && notice?.kind === "ok" ? null : saidOf(notice, why);

  return (
    <>
      <Lead name="Wallets in" note={d.hashtag ? displayHashtag(d.hashtag) : null} figure={n === null ? "—" : n.toLocaleString("en-US")} of={`/${d.thresholdWallets}`}>
        <Pips n={n ?? 0} of={d.thresholdWallets} met={met} />
        <Fate d={d} nowMs={nowMs} />
      </Lead>
      <Facts d={d} ticker={launch.ticker} nowMs={nowMs} />
      <div className={c.choice} role="radiogroup" aria-label="Who can take part">
        {(["OPEN", "WHITELIST"] as const).map((mode) => (
          <button key={mode} type="button" role="radio" aria-checked={chosen === mode} disabled={still} className={cn(c.choiceItem, chosen === mode && c.choiceOn)} onClick={() => pick(mode)}>
            {mode === "OPEN" ? "Open" : "Whitelist"}
          </button>
        ))}
      </div>
      {frozen ? null : <PersonSearch ready={busy === null} onOpen={() => setAdding(true)} />}
      <ListHead count={detail.rows.filter((r) => !isOut(r)).length} />
      {detail.rows.length === 0 ? (
        <EmptyList words={whitelist ? "Nobody on the list yet" : "Nobody in yet"} />
      ) : (
        <div className={c.people}>
          {some.map((r) => {
            const out = isOut(r);
            const unsaved = waiting.has(r.wallet);
            const under = [
              r.username ? shortWallet(r.wallet) : null,
              r.points ? `${r.points.toLocaleString("en-US")} pts` : "no points yet",
              unsaved ? "not saved" : null,
            ];
            return (
              <div key={r.wallet} className={cn(c.person, out && c.out)}>
                <Who row={r} />
                <span className={c.personWords}>
                  <span className={cn(c.personName, "block")}>{nameOf(r)}</span>
                  <span className={c.personUnder}>
                    {unsaved ? <i className={c.unsaved} aria-hidden="true" /> : null}
                    <span className="truncate">{under.filter(Boolean).join(" · ")}</span>
                  </span>
                </span>
                {out ? (
                  <button
                    type="button"
                    className={c.word}
                    disabled={still}
                    onClick={() =>
                      whitelist
                        ? void stageOnly(`add:${r.wallet}`, () => api.add({ wallet: r.wallet }, r.username ? { username: r.username, avatarUrl: r.avatarUrl } : undefined))
                        : void stageOnly(`undo:${r.wallet}`, () => api.patch(r.wallet, { status: "CLEARED" }))
                    }
                  >
                    {whitelist ? "Add back" : "Undo"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={c.icon}
                    aria-label={`Remove ${nameOf(r)}`}
                    disabled={still}
                    onClick={() => void stageOnly(`remove:${r.wallet}`, () => api.remove(r.wallet))}
                  >
                    {busy === `remove:${r.wallet}` ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <X size={17} strokeWidth={2.4} aria-hidden="true" />}
                  </button>
                )}
              </div>
            );
          })}
          {more}
        </div>
      )}
      <Foot said={said} slide={foot?.slide ?? null} other={foot?.other} over={detail.rows.length > 0} />
      {adding ? (
        <PersonSheet
          title={whitelist ? "Add to the whitelist" : "Add to the list"}
          isWallet={looksLikeSolanaWallet}
          isOn={isOn}
          busy={busy !== null}
          said={notice?.kind === "err" ? (notice.short ?? notice.text) : null}
          onPick={add}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}

/* ── Founder-curated: a share for each wallet, given out by hand ── */

/** One wallet's share: slide it or type it. */
function Share({ min, max, first, children }: { min: number; max: number; first: number; children: (bps: number) => ReactNode }) {
  const [bps, setBps] = useState(first);
  const [typed, setTyped] = useState<string | null>(null);
  const top = Math.max(min, max);
  const take = (n: number) => setBps(Math.max(min, Math.min(top, n)));
  const last = top - min;
  return (
    <div className={c.edit}>
      <div className={c.editBar}>
        <SlideBar
          label="Share of supply"
          count={last + 1}
          index={bps - min}
          onChange={(i) => {
            setTyped(null);
            setBps(min + i);
          }}
          valueText={bpsPct(bps)}
          ticks={[0.25, 0.5, 0.75].map((q) => Math.round(last * q))}
        />
        <label className={c.box}>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Share of supply, percent"
            value={typed ?? String(bps / 100)}
            onChange={(e) => {
              setTyped(e.target.value);
              const n = percentToBps(e.target.value);
              if (n !== null) take(n);
            }}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          %
        </label>
      </div>
      {children(bps)}
    </div>
  );
}

function Given({ launch, list, back }: { launch: CreatorLaunchVM; list: Drawn; back: Back }) {
  const { detail, api, busy, notice, frozen, signBlock, nowMs } = list;
  const d = detail.campaign;
  const plan = curatedPlan(detail);
  const { stage, publish } = curatedSteps(list, plan);
  const [adding, setAdding] = useAdding(back);
  const [fresh, setFresh] = useState<Picked | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const why = whyNot(list);
  const still = busy !== null || frozen;
  const taken = plan.claimedNoSlice.reduce((n, r) => n + claimedFloorBps(r.claimedRaw, d.allocationBps), 0);
  const left = Math.max(0, d.allocationBps - plan.total - taken);
  const { some, more } = useSome(plan.slices);
  const refusal = plan.slices.length > 0 ? plan.shapeRefusal : null;
  const said = saidOf(notice, why) ?? (refusal ? { kind: "err" as const, text: refusal } : null);

  return (
    <>
      <Lead name="Given out" figure={bpsPct(plan.total + taken)} of={`/${bpsPct(d.allocationBps)}`}>
        <div className={c.shares} aria-hidden="true">
          {plan.slices.map((r) => (
            <i key={r.wallet} style={{ flexGrow: r.sliceBps ?? 0 }} />
          ))}
          {taken > 0 ? <i style={{ flexGrow: taken }} /> : null}
          {left > 0 ? <i className={c.shareLeft} style={{ flexGrow: left }} /> : null}
        </div>
        <Fate d={d} nowMs={nowMs} />
      </Lead>
      <Facts d={d} ticker={launch.ticker} nowMs={nowMs} />
      {frozen ? null : <PersonSearch ready={busy === null && left > 0 && fresh === null} onOpen={() => setAdding(true)} />}
      <ListHead count={plan.slices.length} />
      {plan.slices.length === 0 && fresh === null ? (
        <EmptyList words="Nobody has a share yet" />
      ) : (
        <div className={c.people}>
          {fresh ? (
            <div>
              <div className={c.person}>
                <Who row={"wallet" in fresh ? { username: null, avatarUrl: null } : fresh} />
                <span className={c.personWords}>
                  <span className={cn(c.personName, "block")}>{"wallet" in fresh ? shortWallet(fresh.wallet) : `@${fresh.username}`}</span>
                  <span className={c.personUnder}>New</span>
                </span>
              </div>
              <Share min={1} max={left} first={Math.max(1, Math.round(left / 2))}>
                {(bps) => (
                  <div className={c.editActs}>
                    <button type="button" className={c.quiet} disabled={busy !== null} onClick={() => setFresh(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={cn(c.quiet, c.quietGo)}
                      disabled={still}
                      onClick={() =>
                        void stage("add", async () => {
                          const r =
                            "wallet" in fresh
                              ? await api.add({ wallet: fresh.wallet, sliceBps: bps })
                              : await api.add({ userId: fresh.userId, sliceBps: bps }, { username: fresh.username, avatarUrl: fresh.avatarUrl });
                          if (r.ok) setFresh(null);
                          return r;
                        })
                      }
                    >
                      {busy === "add" ? "Adding…" : `Give ${bpsPct(bps)}`}
                    </button>
                  </div>
                )}
              </Share>
            </div>
          ) : null}
          {some.map((r) => {
            const bps = r.sliceBps ?? 0;
            const floor = claimedFloorBps(r.claimedRaw, d.allocationBps);
            const opened = openRow === r.wallet;
            return (
              <div key={r.wallet}>
                <button type="button" className={c.person} aria-expanded={opened} disabled={frozen} onClick={() => setOpenRow(opened ? null : r.wallet)}>
                  <Who row={r} />
                  <span className={c.personWords}>
                    <span className={cn(c.personName, "block")}>{nameOf(r)}</span>
                    <span className={c.personUnder}>
                      <span className="truncate">{[tokens(bps, launch.ticker), floor > 0 ? `took ${bpsPct(floor)}` : null].filter(Boolean).join(" · ")}</span>
                    </span>
                  </span>
                  <span className={c.figureRight}>{bpsPct(bps)}</span>
                  {frozen ? null : <ChevronRight size={18} aria-hidden="true" className={cn("ml-2 flex-none text-[#6b6c76] transition-transform", opened && "rotate-90")} />}
                </button>
                {opened ? (
                  <Share key={bps} min={Math.max(1, floor)} max={bps + left} first={bps}>
                    {(to) => (
                      <div className={c.editActs}>
                        <button type="button" className={c.quiet} disabled={still || floor > 0} onClick={() => void stage(`remove:${r.wallet}`, () => api.remove(r.wallet))}>
                          {floor > 0 ? "Claimed" : busy === `remove:${r.wallet}` ? "Removing…" : "Remove"}
                        </button>
                        <button
                          type="button"
                          className={cn(c.quiet, c.quietGo)}
                          disabled={still || to === bps}
                          onClick={() =>
                            void stage(`edit:${r.wallet}`, async () => {
                              const done = await api.patch(r.wallet, { sliceBps: to });
                              if (done.ok) setOpenRow(null);
                              return done;
                            })
                          }
                        >
                          {busy === `edit:${r.wallet}` ? "Setting…" : `Set ${bpsPct(to)}`}
                        </button>
                      </div>
                    )}
                  </Share>
                ) : null}
              </div>
            );
          })}
          {more}
          {plan.claimedNoSlice.map((r) => (
            <div key={r.wallet} className={cn(c.person, "opacity-60")}>
              <Who row={r} />
              <span className={c.personWords}>
                <span className={cn(c.personName, "block")}>{nameOf(r)}</span>
                <span className={c.personUnder}>No share now</span>
              </span>
              <span className={c.figureRight}>took {bpsPct(claimedFloorBps(r.claimedRaw, d.allocationBps))}</span>
            </div>
          ))}
        </div>
      )}
      {frozen ? null : (
        <Foot
          said={said}
          slide={{
            id: "publish",
            label: busy === "publish" ? "Publishing…" : plan.slices.length === 0 ? "Add a wallet to publish" : !plan.unpublished ? "Published" : (why ?? "Slide to publish"),
            ready: plan.slices.length > 0 && plan.unpublished && !signBlock && !refusal && busy === null && fresh === null,
            busy: busy === "publish",
            go: () => void publish(),
          }}
          over={plan.slices.length > 0}
        />
      )}
      {adding ? (
        <PersonSheet
          title="Give a share"
          isWallet={looksLikeSolanaWallet}
          isOn={(p) => plan.slices.some((r) => ("wallet" in p ? r.wallet === p.wallet : r.userId === p.userId))}
          busy={busy !== null}
          onPick={(p) => {
            setFresh(p);
            setOpenRow(null);
            setAdding(false);
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}

/* ── An allocation nobody has started yet: its hashtag, and go ── */

function Register({ launch, summary, api, list }: { launch: CreatorLaunchVM; summary: PreLaunchSummary; api: ReadList["api"]; list: ReturnType<typeof usePreLaunchList> }) {
  const r = useRegistration({
    launch,
    summary,
    api,
    onDone: async (n) => {
      const d = await list.reload();
      list.setNotice(n);
      return d;
    },
  });
  const now = Date.now();
  const end = summary.claimEnd ? Date.parse(summary.claimEnd) : null;
  const panes = (
    <div className={c.panes}>
      <Pane name="Extra supply" figure={bpsPct(summary.allocationBps)} under={tokens(summary.allocationBps, launch.ticker)} />
      {end === null ? <Pane name="Runs for" figure={windowLabel(summary.windowSeconds)} /> : <Pane name={end > now ? "Closes in" : "Closed"} figure={end > now ? untilWords(end - now) : cardDate(end)} under={end > now ? fillWhen(end) : undefined} />}
    </div>
  );
  if (r.closed) {
    return (
      <>
        {panes}
        <EmptyList words="It closed before it started, so all of it burns" />
      </>
    );
  }
  const refused = r.live?.status === "unavailable" ? r.live.code : null;
  // One pre-launch to a ticker, whichever coin ran it: no hashtag gets past that.
  const tickerTaken = refused === "TICKER_TAKEN";
  const taken = refused !== null && !tickerTaken;
  const words = taken ? "Taken" : r.live?.status === "available" ? "Yours to use" : r.live?.status === "checking" ? "Checking…" : null;
  const wrong = !r.curated && r.draft.trim() !== "" && !r.verdict.ok;
  return (
    <>
      {panes}
      {r.curated ? null : (
        <label className={cn("box-border flex h-12 items-center gap-1 rounded-[11px] px-3", PANE)}>
          <span className="text-[17px] font-semibold text-[#4de6fb]">#</span>
          <input
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={r.draft}
            onChange={(e) => r.setDraft(e.target.value)}
            placeholder="hashtag"
            aria-label="Campaign hashtag"
            disabled={r.busy}
            className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[17px] font-semibold text-white outline-none placeholder:text-[#5b5d66]"
          />
          {words ? <span className={cn("flex-none text-[13px] font-semibold", taken ? c.bad : words === "Yours to use" ? c.good : "text-[#8b938b]")}>{words}</span> : null}
        </label>
      )}
      <Foot
        said={
          r.notice
            ? { kind: r.notice.kind, text: r.notice.short ?? r.notice.text }
            : tickerTaken
              ? { kind: "err", text: `Another ${launch.ticker} already ran one, so this can't start` }
              : wrong
                ? { kind: "err", text: "Letters, numbers and _ only" }
                : null
        }
        slide={{ id: "start", label: r.busy ? "Starting…" : "Slide to start it", ready: !api.demo && refused === null && (r.curated || !!r.tag), busy: r.busy, go: () => void r.submit() }}
      />
    </>
  );
}

export function PreLaunchBody({ launch, summary, demo, back }: { launch: CreatorLaunchVM; summary: PreLaunchSummary; demo: boolean; back: Back }) {
  // One twin for as long as the drawer is up: a sample's changes live in it.
  const api = useMemo(() => listApi(launch.mint, demo), [launch.mint, demo]);
  const list = usePreLaunchList({ mint: launch.mint, api, open: true, rehearse: true });
  useTick(30_000);
  const { load, loading, detail } = list;
  if (load === null || (loading && !detail && load.kind !== "no-campaign")) return <WaitingRows rows={4} />;
  if (load.kind === "no-campaign") return <Register launch={launch} summary={summary} api={api} list={list} />;
  if (!detail) return <ReadAgain onAgain={() => void list.reload()} />;
  const drawn: Drawn = { ...list, detail, api };
  return detail.campaign.mode === "CURATED" ? <Given launch={launch} list={drawn} back={back} /> : <Farmed launch={launch} list={drawn} back={back} />;
}
