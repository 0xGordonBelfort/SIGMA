"use client";

// The token page's Holders tab: who holds it, or who has sold out of it, of
// everybody or of the people the reader follows (the founder's four references
// of 2026-12-24).
//
// WHERE EACH LIST COMES FROM
//   a launch on Solana   its largest wallets, GET /api/launchpad/[mint]/holders,
//                        and who has closed a trade, .../holders/closed: both
//                        replayed from the launch's own trade ledger
//   any other token      the Sigma members who hold it, GET
//                        /api/market-tokens/members: nobody serves the largest
//                        wallets of a token that did not launch here
//   Following            the same members read, asked for the people the reader
//                        follows, whatever the token is
//
// A HOLDER'S FIGURES are their tokens at today's price, the market cap they
// came in at and their move since. A wallet with no recorded buy still held
// (tokens sent in, the creator's own allocation, a token that did not launch
// here) has an em dash for the last two. A stock's entry is a price: its buys
// are on record in dollars.
//
// SAMPLES. A sample token's holders are the sample book, and nothing is read.
// With the viewer's Demo switch on, a real token whose list came back empty
// shows it too; with it off the list says it is empty. A sample row is a
// person of a few thousand dollars, by the founder's word ("The user below
// will be a @ handle like @max or @brettguy and then the number held should be
// realistic"), with no badge, by the founder's word too.

import { useMemo } from "react";
import { tv2ShortAddr } from "@/components/launchpad/tradeViewV2/tokenContext";
import type { ClosedHolder, MembersAnswer, OpenHolder } from "@/lib/holders/types";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import type { HolderSubject } from "./HolderDrawer";
import { HolderRow, ThesisBlock } from "./HolderRow";
import { ClosedList, HoldersControls, type HolderBook } from "./HoldersParts";
import { SAMPLE_HANDLES, holderEntry, ratioNow, sampleHolding, usdCompact, usdPrice } from "./phoneTokenMath";
import p from "./phoneToken.module.css";
import { useSampleFollows } from "./sampleFollows";
import { sampleClosed, sampleWords } from "./tabSamples";
import { EmptyList, ReadAgain, WaitingRows } from "./TabParts";
import { closedUrl, hasLedger, holdersUrl, membersUrl, type TabToken } from "./tabToken";
import type { ThesisActions } from "./ThesisTab";
import { useAtRead, useRead } from "./useRead";
import type { TokenTheses } from "./useTokenTheses";

/** GET /api/launchpad/[mint]/holders and .../holders/closed, as much of them
 *  as this reads. */
interface LedgerAnswer {
  holders?: {
    owner: string | null;
    tokenAccount?: string;
    amount: number;
    handle: string | null;
    avatarUrl: string | null;
    entryRatio: number | null;
  }[];
  closed?: ClosedHolder[];
  error?: string;
}

/** Holders re-read while the list is open; a book of closed trades is not. */
const EVERY_MS = 60_000;
const SAMPLE_ROWS = 20;

const at = (handle: string) => `@${handle.replace(/^@/, "")}`;
const bare = (handle: string) => handle.replace(/^@/, "").toLowerCase();

/** What is written under a holder's row: a member's own latest words, or a
 *  sample holder's. Where the Thesis tab has a sample person's thesis it is that
 *  one, the same words, age and counts on both; else a line from the sample
 *  book. Never a real person's words under a made-up holder, nor the other way
 *  round. */
export function useHolderWords(theses: TokenTheses, mint: string, opened: number) {
  // Each person's latest thesis, by their handle (the list is newest first).
  const saidBy = useMemo(() => {
    const map = new Map<string, TokenThesis>();
    for (const t of theses.theses) {
      const key = bare(t.author.handle);
      if (t.text && !map.has(key)) map.set(key, t);
    }
    return map;
  }, [theses.theses]);
  return {
    ofMember: (handle: string | null) => (handle && !theses.sample ? saidBy.get(bare(handle)) : undefined),
    ofSample: (handle: string, i: number) => {
      const said = theses.sample ? saidBy.get(handle) : undefined;
      if (said) return said;
      const loose = sampleWords(mint, i, handle, opened);
      return loose ? theses.laid(loose) : undefined;
    },
  };
}

interface Row {
  key: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  entry: string | null;
  valueUsd: number | null;
  movePct: number | null;
  subject: HolderSubject;
  words: TokenThesis | undefined;
}

export function HoldersTab({
  token,
  priceUsd,
  capUsd,
  capAtOpen,
  priceAtOpen,
  demo,
  opened,
  now,
  following,
  onFollowing,
  book,
  onBook,
  theses,
  on,
  onOpen,
  onMarket,
}: {
  token: TabToken;
  priceUsd: number | null;
  capUsd: number | null;
  /** What the page opened with: a sample book is made from these. */
  capAtOpen: number | null;
  priceAtOpen: number | null;
  /** The viewer's Demo switch. */
  demo: boolean;
  opened: number;
  now: number;
  following: boolean;
  onFollowing: (on: boolean) => void;
  book: HolderBook;
  onBook: (book: HolderBook) => void;
  /** What has been said about the token, for the words under who said it. */
  theses: TokenTheses;
  on: ThesisActions;
  /** A row was tapped: the drawer about that holder. */
  onOpen: (who: HolderSubject) => void;
  /** The money sign beside Open / Closed: a thesis market on this token. */
  onMarket: () => void;
}) {
  const ledger = hasLedger(token);
  const url = following ? membersUrl(token, "following") : !ledger ? membersUrl(token, "everyone") : book === "open" ? holdersUrl(token) : closedUrl(token);
  const read = useRead<Partial<MembersAnswer> & LedgerAnswer>(url, book === "open" ? EVERY_MS : 0);
  // The ledger's figures are ratios to its latest trade: they are kept beside
  // the market cap and the price they were read at (phoneTokenMath.ratioNow).
  const capAtRead = useAtRead(read.data, capUsd);
  const priceAtRead = useAtRead(read.data, priceUsd);

  const open = useMemo((): OpenHolder[] => {
    if (read.data?.open) return read.data.open;
    return (read.data?.holders ?? [])
      .map((h, i) => ({
        key: h.owner ?? h.tokenAccount ?? `slot-${i}`,
        owner: h.owner,
        handle: h.handle,
        name: h.owner || h.tokenAccount ? tv2ShortAddr((h.owner ?? h.tokenAccount) as string) : null,
        avatarUrl: h.avatarUrl,
        tokens: h.amount,
        entryRatio: h.entryRatio,
        entryUsd: null,
      }))
      .filter((h) => h.tokens > 0);
  }, [read.data]);
  const closed = read.data?.closed ?? [];

  // ── The sample book, where nothing real is to be had ──
  const none = book === "open" ? open.length === 0 : closed.length === 0;
  const sample = token.kind === "demo" || (demo && !read.loading && !read.failed && none);
  const follows = useSampleFollows();
  const madeClosed = useMemo(
    () => (sample && book === "closed" && priceAtOpen !== null ? sampleClosed(token.address, priceAtOpen, opened) : []),
    [sample, book, priceAtOpen, token.address, opened]
  );

  const words = useHolderWords(theses, token.address, opened);
  const stock = token.kind === "stock";
  const rows: Row[] = [];
  if (book === "open" && sample && capAtOpen !== null) {
    for (let i = 0; i < SAMPLE_ROWS; i += 1) {
      const handle = SAMPLE_HANDLES[i % SAMPLE_HANDLES.length];
      if (following && !follows(handle)) continue;
      const h = sampleHolding(token.address, i, capAtOpen, null, capUsd);
      const ratio = h.entryCapUsd !== null && capUsd !== null && capUsd > 0 ? h.entryCapUsd / capUsd : null;
      rows.push({
        key: `demo-holder-${i}`,
        name: at(handle),
        handle: null,
        avatarUrl: null,
        entry:
          stock && ratio !== null && priceUsd !== null
            ? usdPrice(priceUsd * ratio)
            : h.entryCapUsd !== null
              ? `${usdCompact(h.entryCapUsd, 1)} MC`
              : null,
        valueUsd: h.valueUsd,
        movePct: h.movePct,
        words: words.ofSample(handle, i),
        subject: {
          key: `demo-holder-${i}`,
          name: at(handle),
          handle: null,
          avatarUrl: null,
          owner: null,
          sample: i,
          tokens: priceUsd !== null && priceUsd > 0 ? h.valueUsd / priceUsd : null,
          valueUsd: h.valueUsd,
          entryRatio: ratio,
        },
      });
    }
  } else if (book === "open" && !sample) {
    for (const h of open) {
      const name = h.handle ? at(h.handle) : (h.name ?? "—");
      const value = priceUsd !== null && priceUsd > 0 ? h.tokens * priceUsd : null;
      // What was bought for dollars has its entry in dollars; a launch's is a
      // ratio to its latest trade. A coin's is shown as the market cap it was,
      // a stock's as the price.
      const ratio = h.entryUsd !== null ? (priceUsd !== null && priceUsd > 0 ? h.entryUsd / priceUsd : null) : ratioNow(h.entryRatio, capAtRead, capUsd);
      const came = holderEntry(ratio, capUsd);
      const cap = stock ? null : came.entryCapUsd;
      rows.push({
        key: h.key,
        name,
        handle: h.handle,
        avatarUrl: h.avatarUrl,
        entry: cap !== null ? `${usdCompact(cap, 1)} MC` : h.entryUsd !== null ? usdPrice(h.entryUsd) : null,
        valueUsd: value,
        movePct: came.movePct,
        words: words.ofMember(h.handle),
        subject: { key: h.key, name, handle: h.handle, avatarUrl: h.avatarUrl, owner: h.owner, sample: null, tokens: h.tokens, valueUsd: value, entryRatio: ratio },
      });
    }
  }
  const sold = sample ? (following ? madeClosed.filter((r) => r.handle && follows(r.handle)) : madeClosed) : closed;

  const nobody =
    book === "open"
      ? following
        ? "No one you follow is holding"
        : ledger
          ? "No holders to show yet"
          : "No one on Sigma is holding yet"
      : following
        ? "No one you follow has closed a trade"
        : ledger
          ? "No closed trades yet"
          : "No closed trades to show yet";
  const list =
    !sample && read.failed ? (
      <ReadAgain onAgain={read.reload} />
    ) : !sample && read.loading ? (
      <WaitingRows />
    ) : !sample && read.status === 401 ? (
      <EmptyList words="Sign in to see this" />
    ) : book === "closed" ? (
      sold.length > 0 ? (
        <ClosedList rows={sold} priceAtRead={sample ? priceAtOpen : priceAtRead} />
      ) : (
        <EmptyList words={nobody} />
      )
    ) : rows.length > 0 ? (
      <div className={p.list}>
        {rows.map((r) => (
          <HolderRow
            key={r.key}
            name={r.name}
            handle={r.handle}
            avatarUrl={r.avatarUrl}
            entry={r.entry}
            valueUsd={r.valueUsd}
            movePct={r.movePct}
            onOpen={() => onOpen(r.subject)}
          >
            {r.words ? <ThesisBlock t={r.words} now={now} on={on} /> : null}
          </HolderRow>
        ))}
      </div>
    ) : (
      <EmptyList words={nobody} />
    );

  return (
    <>
      <HoldersControls following={following} onFollowing={onFollowing} book={book} onBook={onBook} onMarket={onMarket} />
      {list}
    </>
  );
}
