"use client";

// What the signed-in account is worth and the cash in it, from the same reads
// and by the same rule as the homepage's balance (feed/home/homeBalance): every
// part known, or no figure. Only for the reader's own profile: none of these
// reads can be asked about anybody else.

import { accountTotal, walletUsd } from "@/components/feed/home/homeBalance";
import { useTestFunds } from "@/components/feed/home/useTestFunds";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";

export function useOwnWorth(): { totalUsd: number | null; cashUsd: number | null } {
  const wallet = useSigmaWallet();
  const session = useSigmaSessionWallet();
  const { price: solUsd } = useSolUsd();
  const ledger = useLedgerBalance();
  const testUsd = useTestFunds();
  const cashUsd = ledger.balance ? microUsdToDisplay(ledger.balance.available) : null;
  const inWallet = walletUsd({ solBalance: wallet.solBalance, solUsd, noWallet: wallet.address == null && session.status === "resolved" });
  return { totalUsd: accountTotal([inWallet, cashUsd, testUsd]), cashUsd };
}
