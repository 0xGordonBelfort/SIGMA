import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import { deriveSigmaConfig, PLATFORM_TREASURY } from "@/lib/solana/programs";
import { decodeConfigAccount } from "@/lib/solana/marketDecode";

/** Sigma's treasury as THE SERVER knows it — the launchpad Config's
 *  `platform_treasury` read from chain, the same address every buy and sell
 *  is constrained to; the env value only as a fallback for a cluster without
 *  that Config; never the System Program's address (the env default). Used
 *  by /confirm to check the royalty config and by the mint routes as the
 *  destination of the 1% mint fee. */
export async function expectedTreasury(connection: Connection): Promise<PublicKey | null> {
  try {
    const [configPda] = deriveSigmaConfig();
    const info = await connection.getAccountInfo(configPda, "confirmed");
    const cfg = info ? decodeConfigAccount(info.data) : null;
    if (cfg?.platformTreasury) {
      const pk = new PublicKey(cfg.platformTreasury);
      if (!pk.equals(PublicKey.default)) return pk;
    }
  } catch {
    /* fall through */
  }
  return PLATFORM_TREASURY.equals(PublicKey.default) ? null : PLATFORM_TREASURY;
}

export function serverConnection(): Connection | null {
  const url = process.env.SOLANA_RPC_URL?.trim();
  return url ? new Connection(url, "confirmed") : null;
}
