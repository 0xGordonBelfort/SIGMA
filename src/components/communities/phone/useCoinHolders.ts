"use client";

// Who holds a coin, for the two lists of its page that say so. A launch on Solana has its largest
// wallets on record (GET /api/launchpad/[mint]/holders); of any other the members of Sigma who
// hold it are known, and no others (GET /api/market-tokens/members): as the token page has it
// (token/phone/HoldersTab).

import { useMemo } from "react";
import { tv2ShortAddr } from "@/components/launchpad/tradeViewV2/tokenContext";
import { holderEntry, ratioNow, SAMPLE_HANDLES, sampleHolding } from "@/components/token/phone/phoneTokenMath";
import { hasLedger, holdersUrl, membersUrl, type TabToken } from "@/components/token/phone/tabToken";
import { useAtRead, useRead } from "@/components/token/phone/useRead";
import type { MembersAnswer } from "@/lib/holders/types";
import type { CoinOf } from "./rules";

/** What each list of the page is about. */
export interface Asked {
  coin: CoinOf;
  token: TabToken;
  /** The viewer's Demo switch. */
  demo: boolean;
  capUsd: number | null;
  priceUsd: number | null;
  /** The first market cap the page had: samples are made from it. */
  capAtOpen: number | null;
}

export interface CoinHolder {
  key: string;
  /** "@rowdy", or a wallet, shortened. */
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  /** The market cap they came in at. */
  entryCapUsd: number | null;
  movePct: number | null;
  valueUsd: number | null;
  tokens: number | null;
  /** Of the whole supply. */
  pct: number | null;
  dev: boolean;
}

interface LedgerAnswer {
  holders?: { owner: string | null; tokenAccount: string; amount: number; pct: number; isDev: boolean; handle: string | null; avatarUrl: string | null; entryRatio: number | null }[];
  top10Pct?: number | null;
  /** The chain could not be read: that nobody is listed says nothing. */
  error?: string;
}

const EVERY_MS = 60_000;
const SAMPLE_ROWS = 20;

const at = (handle: string) => `@${handle.replace(/^@/, "")}`;

export function useCoinHolders({ token, demo, capUsd, priceUsd, capAtOpen }: Asked) {
  const ledger = hasLedger(token);
  const read = useRead<LedgerAnswer & Partial<MembersAnswer>>(ledger ? holdersUrl(token) : membersUrl(token, "everyone"), EVERY_MS);
  const { data } = read;
  const capAtRead = useAtRead(data, capUsd);

  const real = useMemo((): CoinHolder[] | null => {
    const list = ledger
      ? data?.holders?.map((h) => ({ key: h.owner ?? h.tokenAccount, name: h.handle ? at(h.handle) : tv2ShortAddr(h.owner ?? h.tokenAccount), handle: h.handle, avatarUrl: h.avatarUrl, tokens: h.amount, ratio: h.entryRatio, pct: h.pct, dev: h.isDev }))
      : data?.open?.map((h) => ({ key: h.key, name: h.handle ? at(h.handle) : (h.name ?? "—"), handle: h.handle, avatarUrl: h.avatarUrl, tokens: h.tokens, ratio: h.entryRatio, pct: null, dev: false }));
    if (!list || data?.error) return null;
    return list
      .filter((h) => h.tokens > 0)
      .map(({ ratio, ...h }) => ({ ...h, ...holderEntry(ratioNow(ratio, capAtRead, capUsd), capUsd), valueUsd: priceUsd !== null ? h.tokens * priceUsd : null }));
  }, [data, ledger, capAtRead, capUsd, priceUsd]);

  // As on the token page: a sample coin's, and with the Demo switch on those of one nobody holds.
  const sample = token.kind === "demo" || (demo && real?.length === 0);
  const made = useMemo(
    (): CoinHolder[] =>
      sample
        ? SAMPLE_HANDLES.slice(0, SAMPLE_ROWS).map((handle, i) => ({ key: `demo-holder-${i}`, name: at(handle), handle: null, avatarUrl: null, ...sampleHolding(token.address, i, capAtOpen, null, capUsd), tokens: null, pct: null, dev: false }))
        : [],
    [sample, token.address, capAtOpen, capUsd]
  );

  return {
    /** Null while it is read, and where it could not be. */
    rows: sample ? made : real,
    /** What the ten largest have between them. */
    top10Pct: sample ? null : (data?.top10Pct ?? null),
    failed: !sample && !read.loading && real === null,
    again: read.reload,
    /** Its largest wallets, whoever they are of. */
    whole: ledger,
  };
}
