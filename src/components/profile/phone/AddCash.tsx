"use client";

// Adding cash, on the founder's references of 2026-12-25: which way ("03" and
// "05"), buying with Apple Pay ("04"), which network ("09") and which exchange
// ("10"). The address itself has no reference: it is these drawers' own look.
//
// ⚠️ ONLY WHAT WORKS IS OFFERED. A bank transfer and a token bought with Apple Pay
// have nobody behind them yet, so those two are drawn on a practice run alone
// (token/phone/practice). A card buys on Solana only, and an address is offered
// only where a deposit is counted (./deposit). An exchange is that address too:
// every one of them sends to one, and none is signed in to from here.

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, Copy, Landmark, Loader2, QrCode, Search } from "lucide-react";
import { useWorkspaceTokens, type BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { copyText } from "@/components/token/phone/copyText";
import { pctAbs, usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { AppleGlyph } from "@/components/ui/AppleGlyph";
import { chainSign } from "@/lib/marketTokens/chainSign";
import { tryFundWallet, useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { encodeQr, qrPath } from "@/lib/qr/encode";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { cn } from "@/lib/utils";
import type { Held } from "./book";
import { depositNetworks, networksFrom, type DepositNetwork } from "./deposit";
import f from "./funds.module.css";
import l from "./lists.module.css";
import { CoinbaseMark, InMark } from "./marks";
import { Row, WaitRows } from "./Row";
import { useDepositAddress } from "./useDepositAddress";

type Step = { at: "ways" } | { at: "networks"; from?: string } | { at: "address"; to: DepositNetwork; from?: string } | { at: "exchange" } | { at: "buy" };

/** Exchanges and apps people keep their dollars in, Robinhood first (founder,
 *  2026-12-26). */
const EXCHANGES: readonly { name: string; mark: ReactNode }[] = [
  { name: "Robinhood", mark: <ChainPlate chain="robinhood" size={26} className={f.logo} /> },
  { name: "Coinbase", mark: <CoinbaseMark size={26} /> },
  { name: "Binance", mark: <Logo at="52/large/binance.jpg" /> },
  { name: "Kraken", mark: <Logo at="29/large/kraken.jpg" /> },
  { name: "OKX", mark: <Logo at="96/large/WeChat_Image_20220117220452.png" /> },
  { name: "Crypto.com", mark: <Logo at="589/large/h2oMjPp6_400x400.jpg" /> },
  { name: "Bybit", mark: <Logo at="698/large/bybit_spot.png" /> },
];

/** An exchange's own mark, from CoinGecko's list of them. */
function Logo({ at }: { at: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`https://coin-images.coingecko.com/markets/images/${at}`} alt="" width={26} height={26} loading="lazy" className={f.logo} />;
}

export function ApplePay({ size }: { size: number }) {
  return (
    <span className={f.pay} style={{ fontSize: size }} aria-label="Apple Pay">
      <AppleGlyph size={Math.round(size * 1.02)} className={f.apple} />
      Pay
    </span>
  );
}

/** One way in or out of the cash balance: a row of its drawers. */
export function Way({ mark, name, tag, under, open, onClick }: { mark: ReactNode; name: string; tag?: string; under?: string; /** Undefined for one that goes on to another screen. */ open?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={f.way} aria-expanded={open} onClick={onClick}>
      <span className={f.tile} aria-hidden="true">
        {mark}
      </span>
      <span className={f.words}>
        <span className={f.name}>
          {name}
          {tag ? <span className={f.tag}>{tag}</span> : null}
        </span>
        {under ? <span className={f.under}>{under}</span> : null}
      </span>
      {open ? <ChevronDown className={f.arrow} size={18} aria-hidden="true" /> : <ChevronRight className={f.arrow} size={18} aria-hidden="true" />}
    </button>
  );
}

/** Robinhood's alone, wherever it is offered: a list without it has no such
 *  word. Grey text and no badge, midway between the name and its mark (founder,
 *  2026-12-26). */
const Recommended = () => <span className={f.first}>(Recommended)</span>;

function Card({ name, tag, first, under, mark, busy, onClick }: { name: string; tag?: string; first?: boolean; under?: string; mark: ReactNode; busy?: boolean; onClick?: () => void }) {
  return (
    <button type="button" className={cn(f.card, !under && f.cardShort)} disabled={busy} onClick={onClick}>
      <span className={f.words}>
        <span className={f.name}>
          {name}
          {tag ? <span className={f.tag}>{tag}</span> : null}
          {first ? <Recommended /> : null}
        </span>
        {under ? <span className={f.under}>{under}</span> : null}
      </span>
      <span className={f.cardMark} aria-hidden="true">
        {busy ? <Loader2 size={18} className="animate-spin" /> : mark}
      </span>
    </button>
  );
}

function Address({ to, from, onOther, onBack, onClose }: { to: DepositNetwork; from?: string; /** There are other networks it can be sent on. */ onOther?: () => void; onBack: () => void; onClose: () => void }) {
  const address = useDepositAddress(to.chain);
  const [copied, setCopied] = useState(false);
  const code = address ? encodeQr(address) : null;
  const copy = async () => {
    if (!address || !(await copyText(address))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_600);
  };
  return (
    <ChartSheet title={from ? `Deposit from ${from}` : `Deposit on ${to.name}`} under={from ? `Send ${to.coin} on ${to.name} to this address.` : `Send ${to.coin} to this address.`} onBack={onBack} onClose={onClose} wide>
      <div className={f.address}>
        {code ? (
          <svg className={f.code} viewBox={`-3 -3 ${code.length + 6} ${code.length + 6}`} shapeRendering="crispEdges" role="img" aria-label="Your address as a code">
            <path d={qrPath(code)} fill="#000" />
          </svg>
        ) : (
          <span className={cn(f.code, f.codeWait)} />
        )}
        <p className={f.chars}>{address ?? "Your wallet is still being set up."}</p>
        <button type="button" className={f.copy} disabled={!address} onClick={copy}>
          {copied ? <Check size={17} strokeWidth={2.6} aria-hidden="true" /> : <Copy size={16} strokeWidth={2.3} aria-hidden="true" />}
          {copied ? "Copied" : "Copy address"}
        </button>
        {onOther ? (
          <button type="button" className={f.other} onClick={onOther}>
            Use another network
          </button>
        ) : null}
      </div>
    </ChartSheet>
  );
}

const heldOf = (b: BoardToken): Held => ({
  assetClass: "MEME",
  name: b.name,
  ticker: b.symbol,
  imageUrl: b.imageUrl,
  chain: chainSign({ chain: b.chain, ticker: b.symbol, address: b.tokenAddress }) as DexChain | null,
  marketMint: `${b.chain}:${b.tokenAddress}`,
});

/** A token bought with Apple Pay (reference "04"). */
function BuyTokens({ onCash, onToken, onClose }: { onCash: () => void; onToken: (on: Held) => void; onClose: () => void }) {
  const { rows, loading } = useWorkspaceTokens();
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const shown = rows
    .filter((b) => (b.marketCapUsd ?? 0) > 0 && (b.priceUsd ?? 0) > 0 && b.imageUrl && heldOf(b).chain !== null && stockTokenFor(b.chain, b.tokenAddress) === null)
    .filter((b) => words === "" || b.symbol.toLowerCase().includes(words) || b.name.toLowerCase().includes(words))
    .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0))
    .slice(0, 24);
  return (
    <div className={f.full} role="dialog" aria-modal="true" aria-label="Buy with Apple Pay">
      <button type="button" className={f.fullHandle} aria-label="Close" onClick={onClose} />
      <h2 className={f.fullTitle}>
        Buy with <ApplePay size={18} />
      </h2>
      <label className={f.find}>
        <Search size={17} strokeWidth={2} aria-hidden="true" />
        <input type="search" placeholder="Search for a token" aria-label="Search for a token" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className={f.fullList}>
        <button type="button" className={cn(l.row, f.toCash)} onClick={onCash}>
          <span className={f.toCashMark} aria-hidden="true">
            $
          </span>
          <span className={f.name}>Add to cash balance</span>
          <ChevronRight className={f.arrow} size={18} aria-hidden="true" />
        </button>
        {loading && rows.length === 0 ? <WaitRows rows={7} /> : null}
        {shown.map((b) => (
          <Row
            key={b.key}
            on={heldOf(b)}
            name={b.symbol}
            under={`${usdCompact(b.marketCapUsd ?? 0)} MC`}
            value={usdPrice(b.priceUsd ?? 0)}
            move={
              b.change24hPct === null ? undefined : (
                <span className={b.change24hPct >= 0 ? l.up : l.down}>
                  <span className={cn(l.tri, b.change24hPct >= 0 ? l.triUp : l.triDown)} role="img" aria-label={b.change24hPct >= 0 ? "Up" : "Down"} />
                  {pctAbs(b.change24hPct)}
                </span>
              )
            }
            onOpen={() => onToken(heldOf(b))}
          />
        ))}
      </div>
    </div>
  );
}

export function AddCash({ onToken, onClose }: { onToken: (on: Held) => void; onClose: () => void }) {
  // What has nobody behind it yet: see the note at the top.
  const [drawn] = useState(practiceOn);
  const [step, setStep] = useState<Step>({ at: "ways" });
  const [open, setOpen] = useState<"cash" | "in" | null>("cash");
  const [busy, setBusy] = useState(false);
  const wallet = useSigmaWallet();
  const networks = depositNetworks(drawn);
  const ways = () => setStep({ at: "ways" });
  /** An exchange opens on the address for the best of its networks. */
  const from = (name: string) => {
    const [to] = networksFrom(name, networks);
    if (to) setStep({ at: "address", to, from: name });
  };

  /** Privy's own checkout, with Apple Pay in it. Where it cannot open (it has
   *  said why), the wallet's address is the way in. */
  const card = async () => {
    if (busy) return;
    setBusy(true);
    const opened = await tryFundWallet(wallet, { dollars: true });
    setBusy(false);
    if (opened) return onClose();
    const solana = networks.find((n) => n.chain === "solana");
    if (solana) setStep({ at: "address", to: solana });
  };

  return createPortal(
    <>
      {step.at === "ways" ? (
        <ChartSheet title="Select method" onClose={onClose} wide>
          <div className={f.ways}>
            <Way mark={<span className={f.dollar}>$</span>} name="Add cash" under={drawn ? "Apple Pay, card, or bank transfer" : "Apple Pay or card"} open={open === "cash"} onClick={() => setOpen(open === "cash" ? null : "cash")} />
            {open === "cash" ? (
              <div className={f.cards}>
                <Card name="Apple Pay / Card" tag="Fast" under="Deposit cash with Apple Pay or card" mark={<ApplePay size={16} />} busy={busy} onClick={() => void card()} />
                {drawn ? <Card name="Bank account" tag="Lowest fees" under="US bank transfer · usually 2-3 business days" mark={<Landmark size={20} strokeWidth={2.1} />} /> : null}
              </div>
            ) : null}
            {drawn ? <Way mark={<ApplePay size={12.5} />} name="Buy tokens" tag="Fast" under="Buy PENGU, WIF, BONK, and more" onClick={() => setStep({ at: "buy" })} /> : null}
            <Way mark={<InMark />} name="Transfer in" under="From a wallet, exchange or app" open={open === "in"} onClick={() => setOpen(open === "in" ? null : "in")} />
            {open === "in" ? (
              <div className={f.cards}>
                <Card name="Crypto" under="Receive dollars from a crypto wallet" mark={<QrCode size={20} strokeWidth={2.2} />} onClick={() => setStep({ at: "networks" })} />
                <Card name="Exchanges and apps" under="Robinhood, Coinbase, Binance and more" mark={<ChainPlate chain="robinhood" size={22} className="!rounded-[6px]" />} onClick={() => setStep({ at: "exchange" })} />
              </div>
            ) : null}
          </div>
        </ChartSheet>
      ) : step.at === "networks" ? (
        <ChartSheet title={step.from ? `Deposit from ${step.from}` : "Deposit crypto"} under={step.from ? "Choose the network to send on." : "Choose a network to deposit from."} onBack={() => (step.from ? from(step.from) : ways())} onClose={onClose} wide>
          <div className={f.networks}>
            {(step.from ? networksFrom(step.from, networks) : networks).map((n) => (
              <button key={n.chain} type="button" className={f.network} onClick={() => setStep({ at: "address", to: n, from: step.from })}>
                {n.name}
                {n.chain === "robinhood" ? <Recommended /> : null}
                <ChainPlate chain={n.plate} size={26} className={f.plate} />
              </button>
            ))}
          </div>
        </ChartSheet>
      ) : step.at === "address" ? (
        <Address
          key={step.to.chain}
          to={step.to}
          from={step.from}
          onOther={step.from && networksFrom(step.from, networks).length > 1 ? () => setStep({ at: "networks", from: step.from }) : undefined}
          onBack={() => setStep(step.from ? { at: "exchange" } : { at: "networks" })}
          onClose={onClose}
        />
      ) : step.at === "exchange" ? (
        <ChartSheet title="Deposit" under="Choose an exchange or app to deposit from." onBack={ways} onClose={onClose} wide>
          <div className={cn(f.networks, f.exchanges)}>
            {EXCHANGES.map((x) => (
              <Card key={x.name} name={x.name} first={x.name === "Robinhood"} mark={x.mark} onClick={() => from(x.name)} />
            ))}
          </div>
        </ChartSheet>
      ) : (
        <BuyTokens
          onCash={() => {
            setOpen("cash");
            ways();
          }}
          onToken={onToken}
          onClose={onClose}
        />
      )}
      <ScrollLock />
    </>,
    document.body
  );
}
