"use client";

// The token page's About tab, section for section as the founder's references
// of 2026-12-24 have it: the description and where to read more; the buys and
// sells of a window, each pair as one bar; who holds it; the team's way in;
// and the figures, down to the address.
//
// A row whose figure nobody has is left out, never filled in. A row with an
// arrow leads somewhere.
//
// WHERE THE FIGURES COME FROM
//   a launch         its own row, its tape's counts (GET /api/launchpad/[mint]/
//                    trades) and its largest wallets' share (.../holders)
//   any other token  the market feed, GET /api/market-tokens/about
//   Sigma holders    GET /api/market-tokens/members, for every token
// The market cap and the volume are the page's own, whoever else has one: two
// figures for one thing on one screen would be one too many.

import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronRight, Contact, Copy, Globe, Search, Send } from "lucide-react";
import { useTv2Display, useTv2Launch } from "@/components/launchpad/tradeViewV2/tokenContext";
import { SigmaMark } from "@/components/ui/SigmaMark";
import type { MembersAnswer } from "@/lib/holders/types";
import { quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
import type { TapeKey, TapeWindow, TokenAbout } from "@/lib/marketTokens/tokenFeed";
import { STOCK_TOKEN_IS, stockIssuer } from "@/lib/stocks/spotEquities";
import { demoTokenHolders, demoTokenTrades } from "@/lib/terminal/demoTokenTables";
import { cn } from "@/lib/utils";
import { countCompact, usdCompact } from "./phoneTokenMath";
import { agoWords, twoSides } from "./tabMath";
import { ReadAgain, WaitingRows } from "./TabParts";
import { factsUrl, hasLedger, holdersPage, holdersUrl, membersUrl, tallyUrl, type TabToken } from "./tabToken";
import x from "./tokenTabs.module.css";
import { useRead } from "./useRead";

/** X's own mark, in the text's colour. */
function XMark({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.67l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23Zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64Z" />
    </svg>
  );
}

export interface AboutLine {
  name: string;
  value: ReactNode;
  /** Where the row leads: a page of its own, or a sheet. */
  href?: string;
  onOpen?: () => void;
  /** The figure under the arrow is the row's own, so none is written. */
  mark?: ReactNode;
  /** A sentence, not a figure: it may take two lines. */
  sentence?: boolean;
}

export interface AboutProps {
  words: string | null;
  searchX: string;
  website: string | null;
  xUrl: string | null;
  telegram: string | null;
  /** The buys and sells of each window there is a count for. */
  tape: Partial<Record<TapeKey, TapeWindow | null>> | null;
  window: TapeKey;
  onWindow: (w: TapeKey) => void;
  holders: AboutLine[];
  stats: AboutLine[];
  team: { ticker: string; onOpen: () => void } | null;
  address: string;
  copied: boolean;
  onCopy: () => void;
}

const WINDOWS: readonly [TapeKey, string, string][] = [
  ["5m", "5M", "5 minutes"],
  ["1h", "1H", "1 hour"],
  ["24h", "1D", "1 day"],
];

/** The switch over the bars: which stretch of time they count. */
export function WindowSwitch({ value, onPick }: { value: TapeKey; onPick: (w: TapeKey) => void }) {
  return (
    <div className={x.windows} role="group" aria-label="Over the last">
      {WINDOWS.map(([key, label, spoken]) => (
        <button
          key={key}
          type="button"
          className={cn(x.window, value === key && x.windowOn)}
          aria-label={spoken}
          aria-pressed={value === key}
          onClick={() => onPick(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Two counts over one bar: what bought at the left, what sold at the right.
 *  `sides`: a market's Yes and No, in their own two colours. */
export function Versus({
  left,
  right,
  words,
  money = false,
  sides = false,
}: {
  left: number | null;
  right: number | null;
  words: [string, string];
  money?: boolean;
  sides?: boolean;
}) {
  if (left === null || right === null) return null;
  const say = (n: number) => (money ? usdCompact(n, 1) : n >= 100_000 ? countCompact(n) : n.toLocaleString("en-US"));
  const bar = twoSides(left, right);
  return (
    <div className={x.versus}>
      <div className={cn(x.versusLine, "tabular-nums")}>
        <span>
          <b>{say(left)}</b> {words[0]}
        </span>
        <span>
          <b>{say(right)}</b> {words[1]}
        </span>
      </div>
      <div className={x.versusBar} aria-hidden="true">
        <span className={sides ? x.versusYes : x.versusBuy} style={{ width: `${bar ? bar[0] : 50}%`, opacity: bar ? 1 : 0.25 }} />
        <span className={sides ? x.versusNo : x.versusSell} style={{ flex: 1, opacity: bar ? 1 : 0.25 }} />
      </div>
    </div>
  );
}

export function Line({ line }: { line: AboutLine }) {
  const inner = (
    <>
      <span className={x.lineName}>
        {line.name}
        {line.mark ?? (line.href || line.onOpen ? <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" /> : null)}
      </span>
      <span className={x.lineDots} aria-hidden="true" />
      <span className={cn(x.lineValue, "tabular-nums")}>{line.value}</span>
    </>
  );
  if (line.href) {
    return (
      <a className={x.line} href={line.href} target="_blank" rel="noopener noreferrer">
        {inner}
      </a>
    );
  }
  if (line.onOpen) {
    return (
      <button type="button" className={x.line} onClick={line.onOpen}>
        {inner}
      </button>
    );
  }
  return <div className={cn(x.line, line.sentence && x.lineSentence)}>{inner}</div>;
}

export function AboutView(a: AboutProps) {
  const [open, setOpen] = useState(false);
  const words = a.words?.trim() || null;
  const long = words !== null && words.length > 220;
  const w = a.tape?.[a.window] ?? null;
  return (
    <div className={x.about}>
      <div className={x.aboutHead}>
        <h2 className={x.aboutTitle}>Description</h2>
        <a className={x.aboutX} href={a.searchX} target="_blank" rel="noopener noreferrer">
          <Search size={16} strokeWidth={2.4} aria-hidden="true" />
          Search on X
        </a>
      </div>
      <p className={x.aboutWords}>
        {words === null ? "No description available for this asset" : open || !long ? words : `${words.slice(0, 200).trimEnd()}…`}
        {long && !open ? (
          <button type="button" className="ml-1.5 text-white" onClick={() => setOpen(true)}>
            Read more
          </button>
        ) : null}
      </p>
      {a.website || a.xUrl || a.telegram ? (
        <div className={x.links}>
          {a.website ? (
            <a className={x.link} href={a.website} target="_blank" rel="noopener noreferrer nofollow">
              <Globe size={18} strokeWidth={2} aria-hidden="true" />
              Website
            </a>
          ) : null}
          {a.xUrl ? (
            <a className={x.link} href={a.xUrl} target="_blank" rel="noopener noreferrer nofollow">
              <XMark />
              X/Twitter
            </a>
          ) : null}
          {a.telegram ? (
            <a className={x.link} href={a.telegram} target="_blank" rel="noopener noreferrer nofollow">
              <Send size={16} strokeWidth={2} aria-hidden="true" />
              Telegram
            </a>
          ) : null}
        </div>
      ) : null}

      {a.tape ? (
        <section className={x.part}>
          <div className={x.aboutHead}>
            <h2 className={x.aboutTitle}>Transactions</h2>
            <WindowSwitch value={a.window} onPick={a.onWindow} />
          </div>
          {w ? (
            <>
              <Versus left={w.buys} right={w.sells} words={["buys", "sells"]} />
              <Versus left={w.buyUsd} right={w.sellUsd} words={["vol.", "vol."]} money />
              <Versus left={w.buyers} right={w.sellers} words={["buyers", "sellers"]} />
            </>
          ) : null}
        </section>
      ) : null}

      {a.holders.length > 0 ? (
        <section className={x.part}>
          <h2 className={x.aboutTitle}>Holders</h2>
          <div className={x.lines}>
            {a.holders.map((line) => (
              <Line key={line.name} line={line} />
            ))}
          </div>
        </section>
      ) : null}

      {a.team ? (
        <button type="button" className={x.team} onClick={a.team.onOpen}>
          <Contact size={21} strokeWidth={2} color="#ffffff" aria-hidden="true" />
          <span className={x.teamWords}>
            <span className={x.teamAsk}>On the {a.team.ticker} team?</span>
            <span className={x.teamSay}>Get an organization badge so holders know it is you</span>
          </span>
          <ChevronRight size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}

      <section className={x.part}>
        <h2 className={x.aboutTitle}>Stats</h2>
        <div className={x.lines}>
          {a.stats.map((line) => (
            <Line key={line.name} line={line} />
          ))}
          <button type="button" className={x.line} aria-label={a.copied ? "Address copied" : "Copy contract address"} onClick={a.onCopy}>
            <span className={x.lineName}>
              Contract address
              {a.copied ? <Check size={14} strokeWidth={2.6} color="#4ade80" aria-hidden="true" /> : <Copy size={13} strokeWidth={2.2} aria-hidden="true" />}
            </span>
            <span className={x.lineDots} aria-hidden="true" />
            <span className={x.lineValue}>{a.address.length > 14 ? `${a.address.slice(0, 6)}...${a.address.slice(-4)}` : a.address}</span>
          </button>
        </div>
      </section>
    </div>
  );
}

/** A link the page may open. What a token's maker wrote may be anything: only
 *  a web address is a link, and a bare one gets its https. */
function webLink(raw: string | null | undefined, home?: string): string | null {
  const t = raw?.trim();
  if (!t || /\s/.test(t)) return null;
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
  // "@name" or "name" on a site whose address we know.
  if (home && /^@?[\w.-]+$/.test(t) && !/\.[a-z]{2,}$/i.test(t)) return `${home}${t.replace(/^@/, "")}`;
  return /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t) ? `https://${t}` : null;
}

interface Tally {
  stats?: { buys: number; sells: number; buyers: number; sellers: number; buyUsd: number | null; sellUsd: number | null } | null;
}

const WHOLE = (n: number) => n.toLocaleString("en-US");
/** "1B", not "1000M". */
const supplyWords = (n: number) => countCompact(n).replace(/^1000M$/, "1B").replace(/^1000B$/, "1T");

export function AboutTab({
  token,
  capUsd,
  capAtOpen,
  priceAtOpen,
  now,
  span,
  onSpan,
  copied,
  onCopy,
  onTeam,
  onSplit,
}: {
  token: TabToken;
  capUsd: number | null;
  capAtOpen: number | null;
  priceAtOpen: number | null;
  now: number;
  /** The window the buys and sells are counted over. */
  span: TapeKey;
  onSpan: (w: TapeKey) => void;
  copied: boolean;
  onCopy: () => void;
  /** The way in for the token's own team. */
  onTeam: () => void;
  onSplit: (split: readonly { label: string; pct: number }[]) => void;
}) {
  const launch = useTv2Launch();
  const d = useTv2Display();
  const own = token.kind === "launch";
  const made = token.kind === "demo";
  const facts = useRead<{ about: TokenAbout | null; partial?: boolean }>(own ? null : factsUrl(token));
  const tally = useRead<Tally>(own ? tallyUrl(token, span) : null);
  const top = useRead<{ top10Pct: number | null }>(hasLedger(token) ? holdersUrl(token) : null);
  const members = useRead<MembersAnswer>(membersUrl(token, "everyone"));

  // A sample token's counts are the sample tape's.
  const sampleTape = useMemo(() => {
    if (!made) return null;
    const tape: Partial<Record<TapeKey, TapeWindow | null>> = {};
    for (const key of ["5m", "1h", "24h"] as const) tape[key] = demoTokenTrades(token.address, true, key, 1)?.stats ?? null;
    return { tape, top10: demoTokenHolders(token.address, true)?.top10Pct ?? null };
  }, [made, token.address]);

  // The first answer about a token nobody here launched is all there is to
  // show, so it is waited for. A launch's own row is already here.
  if (facts.loading) return <WaitingRows rows={4} />;
  const about = facts.data?.about ?? null;

  const total = about?.holders?.total ?? (launch.holders > 0 ? launch.holders : null);
  const inside = made ? (total !== null ? Math.round(total * 0.0813) : null) : (members.data?.open.length ?? null);
  const split = about?.holders?.split ?? [];
  const top10 = made ? sampleTape?.top10 : own ? top.data?.top10Pct : split.find((o) => o.label === "Top 10")?.pct;
  const holders: AboutLine[] = [
    ...(top10 != null ? [{ name: "Top 10 holding", value: `${top10.toFixed(2)}%` }] : []),
    ...(inside !== null ? [{ name: "Sigma holders", value: WHOLE(inside) }] : []),
    ...(total !== null && inside !== null
      ? [{ name: "External holders", value: WHOLE(Math.max(0, total - inside)), href: holdersPage(token) ?? undefined }]
      : []),
    ...(total !== null ? [{ name: "Total holders", value: WHOLE(total) }] : []),
    ...(split.length > 1 ? [{ name: "Concentration", value: null, onOpen: () => onSplit(split) }] : []),
  ];

  const supply = about?.supply ?? ((own || made) && capAtOpen !== null && priceAtOpen !== null ? capAtOpen / priceAtOpen : null);
  const createdAt = about?.createdAt ?? (launch.launchedAt ? Date.parse(launch.launchedAt) : NaN);
  const liquidity = made && capUsd !== null ? capUsd * 0.0425 : (about?.liquidityUsd ?? null);
  const pair = about?.pair?.symbol ?? (own || made ? ((launch.quoteAssetKey && quoteAssetByKey(launch.quoteAssetKey)?.symbol) || (token.chain === "robinhood" ? "ETH" : "SOL")) : null);
  const issuer = token.kind === "stock" ? stockIssuer(token.chain, token.address) : null;
  const stats: AboutLine[] = [
    { name: "Market cap", value: usdCompact(capUsd, 1) },
    ...(launch.volumeUsd24h > 0 ? [{ name: "24h volume", value: usdCompact(launch.volumeUsd24h, 1) }] : []),
    ...(liquidity !== null ? [{ name: "Liquidity", value: usdCompact(liquidity, 1) }] : []),
    ...(pair ? [{ name: "Base pair", value: pair }] : []),
    // A stock's is the shares its issuer has minted here, not the company's.
    ...(supply !== null && token.kind !== "stock" ? [{ name: "Supply", value: supplyWords(supply) }] : []),
    ...(Number.isFinite(createdAt) ? [{ name: "Created", value: agoWords(createdAt, now) }] : []),
    ...(own || made
      ? [
          {
            name: "Launchpad",
            value: (
              <>
                Sigma <SigmaMark size={15} title="" />
              </>
            ),
          },
        ]
      : about?.venue
        ? [{ name: "Exchange", value: about.venue }]
        : []),
    { name: "Network", value: d.chain },
    // Whose token it is, and that it is one.
    ...(issuer ? [{ name: "Issuer", value: issuer }] : []),
    ...(token.kind === "stock" ? [{ name: "What you hold", value: STOCK_TOKEN_IS, sentence: true }] : []),
  ];

  const ticker = launch.ticker.replace(/^\$/, "");
  return (
    <>
      <AboutView
        words={d.about || about?.description || launch.tagline || null}
        searchX={`https://x.com/search?q=${encodeURIComponent(`$${ticker}`)}`}
        website={webLink(d.website) ?? webLink(about?.website)}
        xUrl={webLink(d.xHandle, "https://x.com/") ?? webLink(about?.xHandle, "https://x.com/")}
        telegram={webLink(d.telegram, "https://t.me/") ?? webLink(about?.telegram, "https://t.me/")}
        tape={made ? (sampleTape?.tape ?? null) : own ? (tally.loading || tally.data?.stats ? { [span]: tally.data?.stats ?? null } : null) : (about?.tape ?? (facts.data?.partial ? {} : null))}
        window={span}
        onWindow={onSpan}
        holders={holders}
        stats={stats}
        team={token.kind === "stock" ? null : { ticker, onOpen: onTeam }}
        address={token.address}
        copied={copied}
        onCopy={onCopy}
      />
      {facts.failed ? <ReadAgain onAgain={facts.reload} /> : null}
    </>
  );
}
