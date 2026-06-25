import "server-only";

// Did a specific transfer signature land on-chain? Used by the Vault reconciliation sweeper to
// decide whether a stranded PENDING scan's cNFT actually delivered. The result is a TRI-STATE on
// purpose:
//   • "landed"      — the tx confirmed/finalized with no execution error → recover the row to AWARDED.
//   • "not_landed"  — a clean RPC response proves it did NOT land (unknown sig, failed exec, or
//                     never confirmed) → safe to refund.
//   • "unknown"     — the RPC could not be reached / errored → we must NOT refund on this, because
//                     a transient blip would otherwise refund a win that DID deliver (a house-loss).
//                     The sweeper leaves the row PENDING and re-checks on its next run.
// searchTransactionHistory:true so a signature already aged out of the recent-status cache is still
// found. DEPLOYMENT NOTE: like award.ts, this needs DIAMONDS_DAS_RPC_URL to be a FULL RPC endpoint
// (serves getSignatureStatuses), not a DAS-only gateway.
import { Connection } from "@solana/web3.js";
import { DIAMONDS_DAS_RPC_URL } from "../onchain/config";

export type SignatureLanding = "landed" | "not_landed" | "unknown";

export async function checkSignatureLanding(sig: string): Promise<SignatureLanding> {
  if (!DIAMONDS_DAS_RPC_URL) return "unknown";
  const connection = new Connection(DIAMONDS_DAS_RPC_URL, "confirmed");
  try {
    const { value } = await connection.getSignatureStatuses([sig], {
      searchTransactionHistory: true,
    });
    const st = value[0];
    if (st && st.err == null && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      return "landed";
    }
    // Clean response, but not a successful landing: a null status (not in the ledger even after a
    // history search), an execution error, or a still-unconfirmed status on a >15-min-old sig all
    // mean the cNFT did not deliver under this signature → safe to refund.
    return "not_landed";
  } catch {
    return "unknown"; // RPC unreachable → defer the decision, never refund a maybe-delivered win
  }
}
