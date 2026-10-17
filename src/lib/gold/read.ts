// sigma-gold chain reads — the token page's "Rewards to holders" block, the
// dashboard's Gold panel and the gold-hour route all read through here.
//
// ISOMORPHIC: a Connection in, decoded accounts out; no React, no signing. One
// batched `getMultipleAccountsInfo` per read so the config, the vault and the
// viewer's row come from the same slot — a claimable figure computed from a
// config at slot N and a vault at slot N+1 would be off by one trade.

import { Connection, PublicKey } from "@solana/web3.js";
import {
  claimableLamports,
  decodeGoldConfig,
  decodeHolderState,
  reflectedToHolders,
  waitingIncome,
  type GoldConfigAccount,
  type HolderStateAccount,
} from "@/lib/gold/encode";
import { goldConfigPda, goldVaultPda, holderStatePda, isGoldProgramConfigured } from "@/lib/gold/pda";

/** The dataless system PDA's rent floor — a cluster constant, cached once. */
let rentFloorCache: bigint | null = null;
export async function goldVaultRentFloor(connection: Connection): Promise<bigint> {
  if (rentFloorCache === null) {
    rentFloorCache = BigInt(await connection.getMinimumBalanceForRentExemption(0, "confirmed"));
  }
  return rentFloorCache;
}

/** The market's GoldConfig, or null when the mint is not a Gold launch (or
 *  the program is unconfigured — the caller says which, see
 *  isGoldProgramConfigured). */
export async function readGoldConfig(connection: Connection, mint: PublicKey): Promise<GoldConfigAccount | null> {
  if (!isGoldProgramConfigured()) return null;
  const info = await connection.getAccountInfo(goldConfigPda(mint), "confirmed");
  return info ? decodeGoldConfig(info.data) : null;
}

/** A wallet's row, or null when it never enrolled. */
export async function readHolderState(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey
): Promise<HolderStateAccount | null> {
  if (!isGoldProgramConfigured()) return null;
  const info = await connection.getAccountInfo(holderStatePda(mint, wallet), "confirmed");
  return info ? decodeHolderState(info.data) : null;
}

export interface GoldRewardsSnapshot {
  config: GoldConfigAccount;
  /** The vault's whole balance, rent floor included. */
  vaultLamports: bigint;
  rentFloor: bigint;
  /** Lamports reflected to holders so far — folded, plus the unsynced delta
   *  the next touch folds to the holders eligible now. Excludes `waiting`. */
  totalReflected: bigint;
  /** Lamports in the vault that nobody is eligible for yet (eligible supply
   *  is zero): they wait, and go in full to the first enrolled wallet that
   *  holds a balance. 0n whenever someone is eligible. */
  waiting: bigint;
  /** The viewer's row, or null when not enrolled (or no viewer). */
  holder: HolderStateAccount | null;
  /** What `claim` would pay the viewer right now, to the lamport; 0n when
   *  not enrolled. */
  claimable: bigint;
}

/** Everything the two Gold surfaces render, from one slot. Null when the
 *  mint is not a Gold launch. */
export async function readGoldRewards(
  connection: Connection,
  mint: PublicKey,
  viewer: PublicKey | null
): Promise<GoldRewardsSnapshot | null> {
  if (!isGoldProgramConfigured()) return null;
  const keys = [goldConfigPda(mint), goldVaultPda(mint)];
  if (viewer) keys.push(holderStatePda(mint, viewer));
  const [infos, rentFloor] = await Promise.all([
    connection.getMultipleAccountsInfo(keys, "confirmed"),
    goldVaultRentFloor(connection),
  ]);
  const config = infos[0] ? decodeGoldConfig(infos[0].data) : null;
  if (!config) return null;
  const vaultLamports = BigInt(infos[1]?.lamports ?? 0);
  const holder = viewer && infos[2] ? decodeHolderState(infos[2].data) : null;
  return {
    config,
    vaultLamports,
    rentFloor,
    totalReflected: reflectedToHolders(config, vaultLamports, rentFloor),
    waiting: waitingIncome(config, vaultLamports, rentFloor),
    holder,
    claimable: holder ? claimableLamports(config, holder, vaultLamports, rentFloor) : 0n,
  };
}
