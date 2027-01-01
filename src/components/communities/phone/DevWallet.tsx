"use client";

// The wallet a coin was launched from, and what is in it. What it holds is read off the list of
// the largest wallets: a coin nobody keeps such a list of has the wallet and no figure.

import { useMemo } from "react";
import { Copy } from "lucide-react";
import { Line, type AboutLine } from "@/components/token/phone/AboutTab";
import { copyText } from "@/components/token/phone/copyText";
import { countCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { hasLedger } from "@/components/token/phone/tabToken";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { demoTokenHolders } from "@/lib/terminal/demoTokenTables";
import { toast } from "@/lib/ui/toast";
import { CHAINS } from "@/lib/wallets/chains";
import s from "./community.module.css";
import { shortWallet } from "./rules";
import { useCoinHolders, type Asked, type CoinHolder } from "./useCoinHolders";

const explorerOf = (wallet: string): string =>
  wallet.startsWith("0x") ? CHAINS.robinhood.explorerTxUrl.replace(/\/tx\/$/, `/address/${wallet}`) : `https://solscan.io/account/${wallet}${EXPLORER_CLUSTER_PARAM}`;

export function DevWallet(asked: Asked) {
  const { coin, token, capUsd } = asked;
  const { rows, failed, again } = useCoinHolders(asked);
  const wallet = coin.creatorAddress ?? null;
  // A sample coin's is in the table its page has the ten largest from.
  const made = useMemo(() => (coin.made ? demoTokenHolders(token.address, true)?.holders.find((h) => h.isDev) : undefined), [coin.made, token.address]);
  if (!wallet) return <EmptyList words="No dev wallet is on record" />;

  const listed = hasLedger(token);
  const dev: Pick<CoinHolder, "valueUsd" | "tokens" | "pct"> | undefined = made ? { valueUsd: capUsd === null ? null : (capUsd * made.pct) / 100, tokens: made.amount, pct: made.pct } : listed ? rows?.find((h) => h.dev) : undefined;
  const lines: AboutLine[] = [
    {
      name: "Wallet",
      value: shortWallet(wallet),
      mark: <Copy size={13} strokeWidth={2.2} aria-hidden="true" />,
      onOpen: () => void copyText(wallet).then((ok) => toast(ok ? "Copied" : "Couldn't copy it")),
    },
    { name: "Explorer", value: wallet.startsWith("0x") ? "Robinhood" : "Solscan", href: explorerOf(wallet) },
    ...(dev
      ? [
          ...(dev.valueUsd !== null ? [{ name: "Holding", value: usdFull(dev.valueUsd) }] : []),
          ...(dev.pct !== null ? [{ name: "Share of supply", value: `${dev.pct.toFixed(2)}%` }] : []),
          ...(dev.tokens !== null ? [{ name: "Tokens", value: countCompact(dev.tokens) }] : []),
        ]
      : listed && rows
        ? [{ name: "Holding", value: "Not among the largest holders", sentence: true }]
        : []),
  ];
  return (
    <>
      <div className={s.lines}>
        {lines.map((line) => (
          <Line key={line.name} line={line} />
        ))}
      </div>
      {listed && failed ? <ReadAgain onAgain={again} /> : null}
    </>
  );
}
