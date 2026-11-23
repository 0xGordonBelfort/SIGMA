"use client";

// Mounted ONCE in the (app) layout. Renders the app's one Deposit / Withdraw
// sheet (features/perps/FundsSheet.tsx) whenever any surface calls
// openFundingSheet() (fundingSheet.ts). Perps opens the same sheet itself
// with its account in hand; everywhere else comes through here.

import { useSyncExternalStore } from "react";
import { FundsSheet } from "@/features/perps/FundsSheet";
import {
  closeFundingSheet,
  getFundingSheetServerState,
  getFundingSheetState,
  subscribeFundingSheet,
} from "./fundingSheet";

export function FundingSheetHost() {
  const { open, chain, mode } = useSyncExternalStore(
    subscribeFundingSheet,
    getFundingSheetState,
    getFundingSheetServerState,
  );
  if (!open) return null;
  return <FundsSheet chain={chain} mode={mode} onClose={closeFundingSheet} />;
}
