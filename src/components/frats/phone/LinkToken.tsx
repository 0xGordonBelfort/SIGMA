"use client";

// Linking a token to a frat: its founder's. The coins launched here, and a tap links one: it is
// pinned in the room and stands on the frat's page. The server says which there are
// (/api/frats/tokens) and who may (PATCH /api/frats/[id]/link).

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { TokenRow } from "@/components/feed/creators/TokenRow";
import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { Find } from "@/components/profile/phone/Find";
import p from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { useRead } from "@/components/token/phone/useRead";
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import { cn } from "@/lib/utils";
import s from "./frats.module.css";
import type { TheFrat } from "./useFrat";

interface Coin {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  marketCapUsd: number | null;
  change24hPct: number | null;
  chain: string;
}

/** How long the box rests before the server is asked. */
const REST_MS = 200;

const boardRow = (c: Coin): BoardToken => ({
  key: `${c.chain}:${c.mint}`,
  chain: c.chain,
  chainLabel: "",
  tokenAddress: c.mint,
  symbol: c.ticker.replace(/^\$/, ""),
  name: c.name,
  imageUrl: c.imageUrl,
  dexUrl: null,
  priceUsd: null,
  marketCapUsd: c.marketCapUsd,
  volume24hUsd: null,
  liquidityUsd: null,
  change24hPct: c.change24hPct,
  pairCreatedAt: null,
  sample: false,
});

/** `samples`: the Demo switch's own coins, for a frat that is one of its samples. A real frat is
 *  only ever linked to a real one. */
function useCoins(typed: string, samples: boolean) {
  const words = typed.trim();
  const [rested, setRested] = useState(words);
  useEffect(() => {
    const id = window.setTimeout(() => setRested(words), REST_MS);
    return () => window.clearTimeout(id);
  }, [words]);
  const read = useRead<{ tokens?: Coin[] }>(samples ? null : `/api/frats/tokens?q=${encodeURIComponent(rested)}`);
  const made = useMemo(() => {
    if (!samples) return null;
    const q = words.toLowerCase().replace(/^\$/, "");
    return demoFairLaunches(true)
      .filter((l) => l.phase !== "presale" && (!q || l.ticker.toLowerCase().includes(q) || l.name.toLowerCase().includes(q)))
      .slice(0, 40)
      .map((l): Coin => ({ mint: l.mint, ticker: l.ticker, name: l.name, imageUrl: l.imageUrl, marketCapUsd: l.marketCapUsd, change24hPct: l.change24h, chain: l.chain ?? "solana" }));
  }, [samples, words]);
  return { coins: made ?? read.data?.tokens ?? [], waiting: !samples && (read.loading || rested !== words), failed: read.failed, reload: read.reload };
}

export function LinkToken({ the, onLinked, onClose }: { the: TheFrat; onLinked: (ticker: string) => void; onClose: () => void }) {
  const demo = useDemoMode();
  const [typed, setTyped] = useState("");
  const [going, setGoing] = useState<string | null>(null);
  const [no, setNo] = useState<string | null>(null);
  const keyboard = useKeyboardRoom();
  const { coins, waiting, failed, reload } = useCoins(typed, the.pretend && demo);
  const on = the.frat?.linkedMint ?? null;

  const pick = async (coin: Coin) => {
    if (going) return;
    if (coin.mint === on) return onClose();
    setGoing(coin.mint);
    setNo(null);
    const refused = await the.link(coin.mint);
    setGoing(null);
    if (refused) return setNo(refused);
    onClose();
    onLinked(coin.ticker.replace(/^\$/, ""));
  };
  return (
    <TallSheet
      label="Link a token"
      room={keyboard}
      onClose={onClose}
      over={
        <>
          <div className={s.over}>
            <h2>Link a token</h2>
          </div>
          <Find value={typed} onChange={setTyped} of="tokens" />
          {no ? (
            <p className={cn(s.need, s.no)} role="alert">
              {no}
            </p>
          ) : null}
        </>
      }
    >
      {coins.length > 0 ? (
        coins.map((c) => (
          <div key={c.mint} className={going === c.mint ? s.going : undefined}>
            <TokenRow token={boardRow(c)} selected={c.mint === on} onOpen={() => void pick(c)} />
          </div>
        ))
      ) : waiting ? (
        <div className={p.wait}>
          <Loader2 size={18} className="animate-spin" aria-label="Loading" />
        </div>
      ) : failed ? (
        <ReadAgain onAgain={reload} />
      ) : (
        <EmptyList words={typed.trim() ? "No token by that name" : "No tokens yet"} />
      )}
    </TallSheet>
  );
}
