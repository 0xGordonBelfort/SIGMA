"use client";

// The phone's create page.
//
// Founder, 2026-12-25: "We have specific roll out for the create token flow,
// after you hit the plus and then hit the rocket emoji you go to token creation
// page.. you have to pick between launching a token, a NFT collection or 404
// Hybrid Them you pick a chain, Robinhood, Solana , and other evm chains are
// greyed out. Then all 4 contracts we have are greyed out until you pick a
// chain."
//
// So the page lights up from the top: what, then where, then the contract and
// the thing itself. What cannot be picked is greyed out and says nothing.
//
// The bar at the foot always names the next thing to do and a tap goes there.
// With nothing left it is the way to the launch, which only the drawer's slide
// sends (launchpad/phone/LaunchDrawer): a token, a collection and a 404 alike
// ("Use the slide to lauch button with NFTs and 404 hybrid").
//
// Everything it knows and checks, and a launch on Solana, is the desktop
// console's own (useCreateConsole). A token on Robinhood, which the desktop hands
// to its other form, launches from here too (useRobinhoodLaunch).

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { AlarmClock, Check, ChevronLeft, Clock, Coins, HandCoins, ImagePlus, Images, Layers, Link2, Loader2, Percent, Rocket, Split, Target, type LucideIcon } from "lucide-react";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { LaunchDrawer, opensWords, stepWords } from "@/components/launchpad/phone/LaunchDrawer";
import { PHONE_WORDS } from "@/components/launchpad/phone/launchWords";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { windowWords } from "@/components/rewards/phone/Day";
import { DoorRow } from "@/components/rewards/phone/parts";
import r from "@/components/rewards/phone/rewards.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { copyText } from "@/components/token/phone/copyText";
import { countCompact, usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { practiceOn } from "@/components/token/phone/practice";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { isZerocapProgramConfiguredRaw } from "@/lib/zerocap/constants";
import { CHAIN_LABEL, MARKETING_WINDOWS, splitUnder, useCreateConsole, type Chain, type ContractId, type CreateKind } from "../CreateConsole";
import { CreateDrawer, bigRedWants, opensIn, pct, settingsOf, taxWords, type Drawer, type Extra } from "./CreateDrawers";
import { GoldBars, MoneyBag } from "./marks";
import { PairArt, PairSheet, pairOf, pairWords, type PairHome } from "./PairSheet";
import { PICTURES, usePicture, type Picture } from "./picture";
import { useRobinhoodLaunch } from "./useRobinhoodLaunch";
import s from "./create.module.css";

type What = Exclude<CreateKind, "presale">;

const KINDS: readonly { key: What; name: readonly string[]; Mark: LucideIcon }[] = [
  { key: "coins", name: ["Token"], Mark: Coins },
  { key: "nfts", name: ["NFT", "collection"], Mark: Images },
  { key: "hybrids", name: ["404", "Hybrid"], Mark: Layers },
];

/** Robinhood Chain first, then Solana; the other EVM chains stand under them. */
const FIRST: readonly Chain[] = ["ROBINHOOD", "SOLANA"];
const OTHERS: readonly Chain[] = ["ETHEREUM", "BASE", "BNB"];
const PLATE: Record<Chain, DexChain> = { ROBINHOOD: "robinhood", SOLANA: "solana", ETHEREUM: "ethereum", BASE: "base", BNB: "bnb" };

/** The founder's order (2026-11-08). */
const CONTRACTS: readonly { id: ContractId; name: string; line: string; tone: string; mark: ReactNode }[] = [
  { id: "gold", name: "Gold Standard", line: "Shares your fees with holders", tone: s.gold, mark: <GoldBars size={20} /> },
  { id: "zerocap", name: "Zero Capital", line: "3% of supply, yours to claim", tone: s.zero, mark: <HandCoins size={19} strokeWidth={2} /> },
  { id: "bagwork", name: "Bagwork", line: "A tax on every move pays holders", tone: s.bag, mark: <MoneyBag size={20} /> },
  { id: "bigred", name: "Big Red", line: "Your fees buy your token back", tone: s.red, mark: <Target size={19} strokeWidth={2} /> },
];
const contractName = (id: ContractId | null): string => CONTRACTS.find((k) => k.id === id)?.name ?? "";

/** The next thing to do, and the way to it. */
interface Next {
  words: string;
  go: () => void;
  busy?: boolean;
}

export function PhoneCreate() {
  const router = useRouter();
  // Asked once the page is awake: the server cannot know of a practice run.
  const [practice, setPractice] = useState(false);
  useEffect(() => setPractice(practiceOn()), []);
  const form = useCreateConsole({ start: null, practice, words: PHONE_WORDS, extras: false });
  const { chain, contract, split, deployNote } = form;
  const onRobinhood = useRobinhoodLaunch(form);
  const { unsaved } = onRobinhood;
  const { price: solUsd } = useSolUsd();

  const [what, setWhat] = useState<What | null>(null);
  // /create?tab=nfts&chain=ROBINHOOD opens with both picked (the shared form
  // reads the same address).
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "coins" || tab === "nfts") setWhat(tab);
  }, []);

  const [taxBps, setTaxBps] = useState(100);
  const [team, setTeam] = useState<Extra["team"]>(null);
  const [listMode, setListMode] = useState<Extra["listMode"]>("OPEN");
  const extra: Extra = { taxBps, setTaxBps, team, setTeam, listMode, setListMode };
  const [open, setOpen] = useState<Drawer | null>(null);
  const [pairing, setPairing] = useState(false);
  const [launching, setLaunching] = useState(false);
  const shut = useCallback(() => {
    setOpen(null);
    setPairing(false);
  }, []);
  const home: PairHome = chain === "ROBINHOOD" ? "robinhood" : "solana";
  const pair = pairOf(home, form.quoteAssetKey);

  // ── What can be picked ──
  const robinhood = form.launchChains.find((k) => k.chain === "robinhood")?.capabilities ?? null;
  const openKind = (k: What) => k !== "hybrids" || practice;
  const openChain = (k: What | null, on: Chain) => {
    if (k === null || !FIRST.includes(on)) return false;
    if (practice || on === "SOLANA") return true;
    return k === "nfts" ? !deployNote[on] : !form.robinhoodLaunchClosed;
  };
  const openContract = (id: ContractId) => {
    if (chain === null) return false;
    if (practice) return true;
    if (id === "bagwork") return false;
    if (id === "zerocap") return chain === "SOLANA" && isZerocapProgramConfiguredRaw();
    if (chain !== "ROBINHOOD" || !robinhood) return true;
    return !robinhood.paused && (id === "gold" ? robinhood.gold : robinhood.bigRed);
  };

  // ── Picking ──
  const hoursBefore = useRef(0);
  const noList = () => {
    if (!form.marketingOn) return;
    form.setMarketingOn(false);
    form.setLaunchHours(hoursBefore.current);
  };
  const pickWhat = (next: What) => {
    if (next === what) return;
    // The chain stands where the new one is offered on it too.
    const was = chain;
    form.pickKind(next);
    if (was && openChain(next, was)) form.setChain(was);
    if (next === "nfts") noList();
    setWhat(next);
  };
  const pickChain = (next: Chain) => {
    if (next === chain) return;
    form.setChain(next);
    // A wallet and a pre-launch list belong to the chain they were picked on.
    form.setTeamWallet("");
    setTeam(null);
    if (next === "ROBINHOOD") noList();
  };
  const pickContract = (id: ContractId) => {
    if (id === contract) return;
    form.setContract(id);
    form.setSplit(splitUnder(id, split));
    if (id === "bigred") {
      form.setTeamWallet("");
      setTeam(null);
    }
    // Its tax is paid in the chain's own coin.
    if (id === "bagwork") form.setQuoteAssetKey(pairOf(home, "").key);
  };
  // A pre-launch opens a day later: the hours before it come back without it.
  const { marketingOn, launchHours, setMarketingOn, setLaunchHours } = form;
  useEffect(() => {
    if (!marketingOn) hoursBefore.current = launchHours;
  }, [marketingOn, launchHours]);
  const listForm = {
    ...form,
    setMarketingOn: ((on: boolean) => {
      setMarketingOn(on);
      if (!on) setLaunchHours(hoursBefore.current);
    }) as typeof setMarketingOn,
  };

  // ── Its face ──
  const picture = usePicture(form.artUrl, form.setArtUrl, practice);
  const banner = usePicture(form.bannerUrl, form.setBannerUrl, practice);
  const pictureInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const kindsAt = useRef<HTMLDivElement>(null);
  const chainAt = useRef<HTMLFieldSetElement>(null);
  const contractAt = useRef<HTMLFieldSetElement>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const tickerBox = useRef<HTMLInputElement>(null);
  const supplyBox = useRef<HTMLInputElement>(null);
  const priceBox = useRef<HTMLInputElement>(null);

  const nft = what === "nfts";
  const ticker = form.symbol.trim().toUpperCase();
  const [leastName, mostName] = nft ? [3, 48] : [2, 32];
  const [leastTicker, mostTicker] = nft ? [2, 10] : [3, 6];

  const launch = () => {
    form.setError(null);
    form.setNotice(null);
    if (!unsaved) onRobinhood.clear();
    setLaunching(true);
  };

  const next = ((): Next | null => {
    // Live, with no page: nothing else is to be done here until it has one.
    if (unsaved) return { words: `Save $${ticker}'s page`, go: launch };
    const to = (at: RefObject<HTMLElement | null>) => () => at.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // In the tap itself: an iPhone brings the keyboard up for nothing later.
    const into = (box: RefObject<HTMLInputElement | null>) => () => box.current?.focus();
    const door = (d: Drawer) => () => setOpen(d);
    if (what === null) return { words: "Pick what to launch", go: to(kindsAt) };
    if (chain === null) return { words: "Pick a chain", go: to(chainAt) };
    if (what === "coins") {
      if (contract === null) return { words: "Pick a contract", go: to(contractAt) };
      if (split.team > 0 && !form.teamWallet) return { words: "Pick the team wallet", go: door("split") };
      if (split.team > 0 && form.teamCheck?.status !== "ok") {
        const checking = form.teamCheck === null || form.teamCheck.status === "checking";
        return { words: checking ? "Checking the team wallet…" : "Pick another team wallet", go: door("split"), busy: checking };
      }
      const wants = bigRedWants(form, solUsd);
      if (wants) return { words: wants, go: door("bigred") };
    }
    if (picture.sending) return { words: "Sending your picture…", go: () => {}, busy: true };
    if (!form.artUrl) return { words: "Add a picture", go: () => pictureInput.current?.click() };
    if (banner.sending) return { words: "Sending your banner…", go: () => {}, busy: true };
    if (!form.bannerUrl) return { words: "Add a banner", go: () => bannerInput.current?.click() };
    const length = form.name.trim().length;
    if (length === 0) return { words: nft ? "Name your collection" : "Name your token", go: into(nameBox) };
    if (length < leastName) return { words: "Pick a longer name", go: into(nameBox) };
    if (ticker.length === 0) return { words: "Add a ticker", go: into(tickerBox) };
    if (ticker.length < leastTicker) return { words: `${leastTicker} to ${mostTicker} letters for the ticker`, go: into(tickerBox) };
    if (nft && !(form.supplyNum >= 1 && form.supplyNum <= 100_000)) return { words: form.supply.trim() ? "1 to 100,000 for the supply" : "Set the supply", go: into(supplyBox) };
    if (nft && !Number.isFinite(form.priceNum)) return { words: "Check the mint price", go: into(priceBox) };
    if (marketingOn && !form.hashtag.trim()) return { words: "Pick a hashtag", go: door("prelaunch") };
    if (what === "coins" && !form.socialsOk) return { words: "Check your links", go: door("links") };
    return null;
  })();

  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push("/feed");
  };
  const lit = chain !== null;
  const going = form.busy || onRobinhood.busy || form.navigating;
  const under: Record<Drawer, string> = {
    split: [`You ${pct(split.dev)}`, split.holders > 0 ? `Holders ${pct(split.holders)}` : null, split.team > 0 ? `Team ${pct(split.team)}` : null].filter(Boolean).join(" · "),
    hour: windowWords(form.goldHourUtc),
    bigred: `${form.bigRed.mode === "MANUAL" ? "Manual" : Number(form.bigRed.targetMcap) > 0 ? `At ${usdCompact(Number(form.bigRed.targetMcap))}` : "Automatic"} · Buyback ${form.bigRed.buybackBps / 100}%`,
    tax: `${taxWords(taxBps)} on every move`,
    prelaunch: marketingOn
      ? `${form.mktPct}% extra · ${listMode === "OPEN" ? "Open" : "Whitelist"} · ${MARKETING_WINDOWS[form.mktWindow]?.label}`
      : "Off",
    opens: opensIn(launchHours),
    links: [form.socials.website.trim(), form.socials.x.trim()].filter(Boolean).join(" · ") || "Website, X",
    royalty: `${taxWords(form.royaltyBps)} of every resale`,
  };
  const row = (d: Drawer, name: string, mark: ReactNode) => <DoorRow key={d} mark={mark} name={name} under={under[d]} onClick={() => setOpen(d)} dialog />;
  const SETTING: Partial<Record<Drawer, ReactNode>> = {
    split: row("split", "Fee split", <Split size={19} />),
    hour: row("hour", "Golden hour", <AlarmClock size={20} />),
    bigred: row("bigred", "Big Red", <Target size={20} />),
    tax: row("tax", "Tax", <Percent size={18} />),
  };

  return (
    <div className={r.root}>
      <PhoneGround />
      <header className={r.top}>
        <button type="button" className={r.round} aria-label="Back" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.4} />
        </button>
      </header>
      <div className={cn(r.scroll, s.page, unsaved && s.dark)} inert={unsaved !== null}>
        <h1 className={s.title}>Create</h1>
        <div ref={kindsAt} className={s.kinds} role="radiogroup" aria-label="What you launch">
          {KINDS.map(({ key, name, Mark }) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={what === key}
              aria-label={name.join(" ")}
              disabled={!openKind(key)}
              className={cn(s.tile, s.kind, what === key && s.on, !openKind(key) && s.dark)}
              onClick={() => pickWhat(key)}
            >
              <Mark size={23} strokeWidth={1.9} aria-hidden="true" />
              <span className={s.kindName}>
                {name.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </span>
            </button>
          ))}
        </div>

        <fieldset ref={chainAt} className={s.step}>
          <legend className={s.label}>Chain</legend>
          <div className={s.chains} role="radiogroup" aria-label="Chain">
            {FIRST.map((k) => {
              const can = openChain(what, k);
              return (
                <button key={k} type="button" role="radio" aria-checked={chain === k} disabled={!can} className={cn(s.tile, s.chain, chain === k && s.on, !can && s.dark)} onClick={() => pickChain(k)}>
                  <ChainPlate chain={PLATE[k]} size={28} className="rounded-[7px]" />
                  {CHAIN_LABEL[k]}
                </button>
              );
            })}
          </div>
          <div className={s.others}>
            {OTHERS.map((k) => (
              <button key={k} type="button" disabled className={cn(s.tile, s.other, s.dark)}>
                <ChainPlate chain={PLATE[k]} size={16} />
                {CHAIN_LABEL[k]}
              </button>
            ))}
          </div>
        </fieldset>

        {nft ? null : (
          <fieldset ref={contractAt} className={s.step}>
            <legend className={s.label}>Contract</legend>
            <div className={s.contracts} role="radiogroup" aria-label="Contract">
              {what === "hybrids" ? (
                <div role="radio" aria-checked={lit} className={cn(s.tile, s.contract, s.contractWide, lit ? s.on : s.dark)}>
                  <span className={cn(s.mark, s.peg)} aria-hidden="true">
                    <Layers size={19} strokeWidth={2} />
                  </span>
                  <span>
                    <span className={cn(s.contractName, "block")}>404</span>
                    <span className={cn(s.contractLine, "block")}>Each NFT swaps for its tokens, and back</span>
                  </span>
                </div>
              ) : (
                CONTRACTS.map((k, i) => {
                  const can = openContract(k.id);
                  const on = contract === k.id;
                  return (
                    <button
                      key={k.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!can}
                      style={{ "--i": i } as React.CSSProperties}
                      className={cn(s.tile, s.contract, on && s.on, !can && s.dark)}
                      onClick={() => pickContract(k.id)}
                    >
                      <span className={cn(s.mark, k.tone)} aria-hidden="true">
                        {k.mark}
                      </span>
                      <span className={s.contractName}>{k.name}</span>
                      <span className={s.contractLine}>{k.line}</span>
                      {on ? (
                        <span className={s.tick} aria-hidden="true">
                          <Check size={13} strokeWidth={3.4} />
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
            {what === "coins" && lit ? (
              <div className={s.settings}>
                {contract === "bagwork" ? null : <DoorRow mark={<PairArt row={pair} home={home} size={40} bare />} name="Paired with" under={pairWords(pair)} onClick={() => setPairing(true)} dialog />}
                {settingsOf(contract, split.holders).map((d) => SETTING[d])}
              </div>
            ) : null}
          </fieldset>
        )}

        <fieldset className={cn(s.step, s.itself, !lit && s.dark)} disabled={!lit}>
          <Face
            nft={nft}
            picture={picture}
            banner={banner}
            pictureInput={pictureInput}
            bannerInput={bannerInput}
            nameBox={nameBox}
            tickerBox={tickerBox}
            name={form.name}
            setName={form.setName}
            mostName={mostName}
            ticker={form.symbol}
            setTicker={form.setSymbol}
            mostTicker={mostTicker}
            about={form.description}
            setAbout={form.setDescription}
          />
          {nft ? (
            <div className={s.figures}>
              <label className={s.figure}>
                <span className={s.figureName}>Supply</span>
                <span className={s.figureRow}>
                  <input
                    ref={supplyBox}
                    type="text"
                    inputMode="numeric"
                    enterKeyHint="done"
                    autoComplete="off"
                    maxLength={8}
                    placeholder="1,000"
                    value={form.supply.replace(/\B(?=(\d{3})+$)/g, ",")}
                    onChange={(e) => form.setSupply(e.target.value.replace(/\D/g, ""))}
                    onKeyDown={doneOnEnter}
                  />
                </span>
              </label>
              <label className={s.figure}>
                <span className={s.figureName}>Mint price</span>
                <span className={s.figureRow}>
                  {form.price ? "$" : null}
                  <input
                    ref={priceBox}
                    type="text"
                    inputMode="decimal"
                    enterKeyHint="done"
                    autoComplete="off"
                    maxLength={12}
                    placeholder="Free"
                    value={form.price}
                    onChange={(e) => form.setPrice(e.target.value.replace(/,/g, ".").replace(/[$\s]/g, ""))}
                    onKeyDown={doneOnEnter}
                  />
                </span>
              </label>
            </div>
          ) : null}
          <div className={r.rows}>
            {nft || what === "hybrids" ? row("royalty", "Royalty", <Percent size={18} />) : null}
            {!nft && chain !== "ROBINHOOD" ? row("prelaunch", "Pre-launch", <Clock size={19} />) : null}
            {nft ? null : row("opens", "Trading opens", <Rocket size={19} />)}
            {what === "coins" || what === null ? row("links", "Links", <Link2 size={19} />) : null}
          </div>
        </fieldset>
      </div>

      <div className={s.foot}>
        <button type="button" className={cn(s.next, next === null && s.go)} disabled={next?.busy} onClick={next ? next.go : launch}>
          {next?.busy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : null}
          {next ? next.words : `Launch $${ticker}`}
        </button>
      </div>

      {open ? <CreateDrawer open={open} form={listForm} extra={extra} onClose={shut} /> : null}
      {pairing ? <PairSheet home={home} holders={split.holders > 0} value={pair.key} onPick={form.setQuoteAssetKey} onClose={shut} /> : null}
      {launching && !form.created && what && chain ? (
        <LaunchDrawer
          title={`Launch $${ticker}`}
          name={form.name.trim()}
          ticker={ticker}
          art={picture.shown}
          chain={PLATE[chain]}
          under={
            nft
              ? CHAIN_LABEL[chain]
              : opensWords(what === "hybrids" ? "404 Hybrid" : pair.address === null ? contractName(contract) : `${contractName(contract)} · paired with ${pair.symbol}`, launchHours)
          }
          panes={
            nft
              ? [
                  { name: "Supply", figure: countCompact(form.supplyNum) },
                  { name: "Mint price", figure: form.priceNum > 0 ? usdFull(form.priceNum) : "Free" },
                  { name: "Royalty", figure: taxWords(form.royaltyBps) },
                ]
              : []
          }
          buy={form.solanaCoin && (practice || contract === "gold" || contract === "bigred") ? { load: form.sigma.readFirstBuyContext, marketingBps: marketingOn ? form.mktPct * 100 : 0 } : null}
          slide={unsaved ? "Slide to save its page" : "Slide to launch"}
          busy={going}
          step={form.navigating ? "Launched" : (onRobinhood.step ?? stepWords(form.launchStep))}
          error={onRobinhood.error ?? form.error}
          info={form.notice ? "Your wallet needed a moment. Slide again" : null}
          instead={
            unsaved && !unsaved.again
              ? { label: "Copy its address", ready: true, go: () => void copyText(unsaved.token).then((ok) => toast(ok ? "Address copied" : "Couldn't copy it")) }
              : null
          }
          onLaunch={(sol) => void (nft ? form.submitCollection() : chain === "ROBINHOOD" ? onRobinhood.go() : form.submitCoin(sol > 0 ? String(sol) : "", listMode))}
          onClose={() => {
            if (!going) setLaunching(false);
          }}
        />
      ) : null}
      {form.created ? (
        <ChartSheet title={nft ? "Collection saved" : `$${ticker} is live`} onClose={() => {}} wide>
          <ul className={s.list}>
            {form.created.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <a className={r.go} href={form.created.href}>
            {nft ? "Open your collection" : `Open $${ticker}`}
          </a>
        </ChartSheet>
      ) : null}
    </div>
  );
}

const doneOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Enter") e.currentTarget.blur();
};

/** Its banner with its picture over the edge, its name, its ticker and its few
 *  words, each written where it will stand. */
function Face({
  nft,
  picture,
  banner,
  pictureInput,
  bannerInput,
  nameBox,
  tickerBox,
  name,
  setName,
  mostName,
  ticker,
  setTicker,
  mostTicker,
  about,
  setAbout,
}: {
  nft: boolean;
  picture: Picture;
  banner: Picture;
  pictureInput: RefObject<HTMLInputElement | null>;
  bannerInput: RefObject<HTMLInputElement | null>;
  nameBox: RefObject<HTMLInputElement | null>;
  tickerBox: RefObject<HTMLInputElement | null>;
  name: string;
  setName: (v: string) => void;
  mostName: number;
  ticker: string;
  setTicker: (v: string) => void;
  mostTicker: number;
  about: string;
  setAbout: (v: string) => void;
}) {
  // It grows with what is written in it.
  const words = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = words.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [about]);
  return (
    <>
      <div className={s.face}>
        <button type="button" className={s.banner} aria-label={banner.shown ? "Change the banner" : "Add a banner"} onClick={() => bannerInput.current?.click()}>
          {banner.shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={banner.shown} alt="" />
          ) : (
            <span className={s.ask}>
              <ImagePlus size={17} strokeWidth={2} aria-hidden="true" /> Banner
            </span>
          )}
          {banner.sending ? <Sending /> : null}
        </button>
        <button type="button" className={s.art} aria-label={picture.shown ? "Change the picture" : "Add a picture"} onClick={() => pictureInput.current?.click()}>
          {picture.shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={picture.shown} alt="" />
          ) : (
            <ImagePlus size={24} strokeWidth={1.8} aria-hidden="true" />
          )}
          {picture.sending ? <Sending /> : null}
        </button>
        <div className={s.names}>
          <input
            ref={nameBox}
            className={s.name}
            type="text"
            enterKeyHint="next"
            autoCapitalize="words"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={mostName}
            aria-label={nft ? "Collection name" : "Token name"}
            placeholder={nft ? "Collection name" : "Token name"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") tickerBox.current?.focus();
            }}
          />
          <label className={s.ticker}>
            $
            <input
              ref={tickerBox}
              type="text"
              enterKeyHint="done"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={mostTicker}
              aria-label="Ticker"
              placeholder="TICKER"
              value={ticker}
              onChange={(e) => setTicker(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
              onKeyDown={doneOnEnter}
            />
          </label>
        </div>
      </div>
      {picture.failed || banner.failed ? (
        <p role="status" className={s.wrong}>
          That picture didn&apos;t go through. Pick it again, under 8 MB
        </p>
      ) : null}
      <textarea
        ref={words}
        className={s.about}
        rows={2}
        maxLength={nft ? 2_000 : 400}
        aria-label="What it's about"
        placeholder="What's it about?"
        value={about}
        onChange={(e) => setAbout(e.target.value)}
      />
      <Pick box={pictureInput} onPick={picture.take} />
      <Pick box={bannerInput} onPick={banner.take} />
    </>
  );
}

function Sending() {
  return (
    <span className={s.sending}>
      <Loader2 size={20} className="animate-spin" aria-label="Sending" />
    </span>
  );
}

/** The phone's own photo picker. */
function Pick({ box, onPick }: { box: RefObject<HTMLInputElement | null>; onPick: (file: File) => void }) {
  return (
    <input
      ref={box}
      type="file"
      accept={PICTURES}
      className="hidden"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const file = e.target.files?.[0];
        // The same picture can be picked again.
        e.target.value = "";
        if (file) onPick(file);
      }}
    />
  );
}
