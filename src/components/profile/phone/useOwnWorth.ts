"use client";

// What the signed-in account is worth and the cash in it, from the same reads
// and by the same rule as the homepage's balance (feed/home/homeBalance): every
// part known, or no figure. And what it was worth before (lib/profile/worth), ended
// on that figure. That read is made of the same parts by the same rule, so where this
// browser cannot read one of them, the figure is the read's. Only for the reader's own
// profile: none of these reads can be asked about anybody else.

import { useMemo } from "react";
import { accountTotal, walletUsd } from "@/components/feed/home/homeBalance";
import { useTestFunds } from "@/components/feed/home/useTestFunds";
import { useRead } from "@/components/token/phone/useRead";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { answered } from "./useLists";
import { endedOn, flatLines, worthNow, type WorthLines, type WorthRead } from "./worthMath";

const LINES_MS = 5 * 60_000;

export interface OwnWorth {
  totalUsd: number | null;
  cashUsd: number | null;
  /** Null while they are read. */
  lines: WorthLines | null;
}

export function useOwnWorth(): OwnWorth {
  const wallet = useSigmaWallet();
  const session = useSigmaSessionWallet();
  const { price: solUsd } = useSolUsd();
  const ledger = useLedgerBalance();
  const testUsd = useTestFunds();
  const cashUsd = ledger.balance ? microUsdToDisplay(ledger.balance.available) : null;
  const inWallet = walletUsd({ solBalance: wallet.solBalance, solUsd, noWallet: wallet.address == null && session.status === "resolved" });
  const here = accountTotal([inWallet, cashUsd, testUsd]);
  const { data: past, failed } = answered(useRead<WorthRead>("/api/me/worth", LINES_MS));
  const lines = useMemo(() => {
    if (past) return here === null ? past.lines : endedOn(past, here, wallet.address);
    return failed ? flatLines(here ?? 0) : null;
  }, [past, failed, here, wallet.address]);
  return { totalUsd: worthNow(here, past ?? null), cashUsd, lines };
}
