"use client";

// The page a copied position link opens (app/position/[mint]/[owner]): the
// same card the phone token page shares, read fresh, for whoever was sent the
// link. Signed in or not.
//
// Everything on it is one of the token page's own public reads:
//   the token       GET /api/launchpad/[mint]
//   the holder      GET /api/launchpad/[mint]/holders (their row: what they
//                   hold, their average entry, their handle and picture)
//   their trades    GET /api/launchpad/[mint]/holders/[owner]
//   the chart       GET /api/launchpad/[mint]/chart (usePhoneTokenChart), on
//                   the window the drawer would open on (windowFor)
// and the arithmetic is the drawer's (holderPosition.ts), so the card here
// says what the drawer said.
//
// A position is found by the wallet being on the token's holders list WITH an
// entry on record. A wallet that has sold out, has slipped off the list, or
// never bought here has no card: the page says so and still leads to the
// token. It never draws a card with figures it did not read.

import { useEffect, useMemo, useState } from "react";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import h from "./holderDrawer.module.css";
import { cardDate, holderPosition, windowFor } from "./holderPosition";
import { usdCompact } from "./phoneTokenMath";
import type { PositionCardInput } from "./positionCard";
import { PositionCardView } from "./PositionCardView";
import { useHolderFills } from "./useHolderFills";
import { usePhoneTokenChart } from "./usePhoneTokenChart";

interface Token {
  ticker: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  capUsd: number | null;
}

interface Holder {
  amount: number;
  entryRatio: number | null;
  handle: string | null;
  avatarUrl: string | null;
}

const positive = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** undefined: not read yet. null: read, and not there. */
type Read<T> = T | null | undefined;

export function PublicPosition({
  mint,
  owner,
  usd,
  marks,
  refCode,
}: {
  mint: string;
  owner: string;
  /** How the sharer left the card. */
  usd: boolean;
  marks: boolean;
  refCode: string | null;
}) {
  const [token, setToken] = useState<Read<Token>>(undefined);
  const [holder, setHolder] = useState<Read<Holder>>(undefined);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    (async () => {
      let found: Token | null = null;
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}`);
        if (res.ok) {
          const launch = ((await res.json()) as { launch?: Record<string, unknown> }).launch;
          const ticker = text(launch?.ticker);
          if (launch && ticker) {
            found = {
              ticker: ticker.replace(/^\$/, ""),
              name: text(launch.name) ?? ticker,
              imageUrl: text(launch.imageUrl),
              priceUsd: positive(launch.priceUsd),
              capUsd: positive(launch.marketCapUsd),
            };
          }
        }
      } catch {
        // Not read: no card.
      }
      if (live) setToken(found);
    })();
    (async () => {
      let found: Holder | null = null;
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}/holders`);
        if (res.ok) {
          const rows = ((await res.json()) as { holders?: Record<string, unknown>[] }).holders ?? [];
          const row = rows.find((r) => r.owner === owner);
          const amount = positive(row?.amount);
          if (row && amount !== null) {
            found = { amount, entryRatio: positive(row.entryRatio), handle: text(row.handle), avatarUrl: text(row.avatarUrl) };
          }
        }
      } catch {
        // Not read: no card.
      }
      if (live) setHolder(found);
    })();
    return () => {
      live = false;
    };
  }, [mint, owner]);

  const read = useHolderFills(mint, owner);
  const fills = read.fills;
  const range = windowFor(fills && fills.length > 0 ? fills[0].at : null, now) ?? "4h";
  const chart = usePhoneTokenChart(mint, range, token?.capUsd ?? null, null);

  const position = holder && token ? holderPosition(token.priceUsd !== null ? holder.amount * token.priceUsd : null, holder.entryRatio, token.capUsd) : null;
  const name = holder?.handle ? `@${holder.handle.replace(/^@/, "")}` : `${owner.slice(0, 4)}…${owner.slice(-4)}`;
  const input = useMemo<PositionCardInput | null>(() => {
    if (!token || !holder || !position || position.gainPct === null) return null;
    return {
      name,
      avatarUrl: holder.avatarUrl,
      open: true,
      dateText: cardDate(fills && fills.length > 0 ? fills[0].at : now),
      tokenName: token.name,
      tokenImage: token.imageUrl,
      points: chart.points ?? [],
      marks: (fills ?? []).map((f) => ({ t: f.at, side: f.side })),
      gainUsd: position.gainUsd,
      gainPct: position.gainPct,
      investedUsd: position.investedUsd,
      entryWords: usdCompact(position.entryCapUsd, 1),
      currentWords: usdCompact(token.capUsd, 1),
      refCode,
    };
    // `position` is worked out from token and holder on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, holder, name, fills, now, chart.points, refCode]);
  const look = useMemo(() => ({ usd, marks, ref: true, progress: 1 }), [usd, marks]);

  const reading = token === undefined || holder === undefined;
  // Into the app. A referral code goes by way of sign-up, which keeps it and
  // sends a visitor who already has an account straight on.
  const onward = token
    ? refCode
      ? `/signup?ref=${encodeURIComponent(refCode)}&next=${encodeURIComponent(tokenHref(mint))}`
      : tokenHref(mint)
    : "/";

  return (
    <main className={h.publicRoot}>
      <div className={h.publicBody}>
        <h1 className={h.shareTitle}>Position</h1>
        <div className={h.shareCard}>
          {input ? (
            <PositionCardView
              input={input}
              look={look}
              label={`${name}'s ${token?.ticker ?? ""} position on Sigma: ${(position?.gainPct ?? 0) >= 0 ? "up" : "down"} ${Math.abs(position?.gainPct ?? 0).toFixed(2)}%`}
            />
          ) : (
            <div className={h.publicBlank}>
              {reading
                ? ""
                : token
                  ? `This position isn't on ${token.ticker}'s holders list right now`
                  : "This token isn't on Sigma"}
            </div>
          )}
        </div>
        {reading ? null : (
          <a className={h.publicOpen} href={onward}>
            {token ? `Open ${token.ticker} on Sigma` : "Open Sigma"}
          </a>
        )}
      </div>
    </main>
  );
}
