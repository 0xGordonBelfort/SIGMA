// What a stock's token is, on the page of a pool that holds one: who issued it, and what
// whoever holds it has. Two rows of that page's list.

import { STOCK_TOKEN_IS, stockIssuer } from "@/lib/stocks/spotEquities";
import p from "./pools.module.css";
import type { PoolHome } from "./types";

export function StockLines({ home, stocks }: { home: PoolHome; stocks: readonly { address: string }[] }) {
  const issuers = [...new Set(stocks.flatMap(({ address }) => stockIssuer(home, address) ?? []))];
  return (
    <>
      {issuers.length > 0 ? (
        <div>
          <dt>Issuer</dt>
          <dd>{issuers.join(", ")}</dd>
        </div>
      ) : null}
      <div>
        <dt>What you hold</dt>
        <dd className={p.sentence}>{STOCK_TOKEN_IS}</dd>
      </div>
    </>
  );
}
