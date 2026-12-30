// NOTE: deliberately NOT `import "server-only"` — reached from the plain Node
// sidecars in scripts/ through the router.

// What a coin is, read from its own account on chain: which token program keeps
// it, how many decimals it has, and whether that program takes a cut of every
// transfer.
//
// None of it can change once the coin exists (Token-2022 fixes a mint's
// extensions when the mint is made), so one read lasts as long as the process.

import { type Connection, PublicKey } from "@solana/web3.js";
import {
  ExtensionType,
  getAssociatedTokenAddressSync,
  getExtensionTypes,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackMint,
} from "@solana/spl-token";

export type MintFacts = {
  mint: PublicKey;
  program: PublicKey;
  decimals: number;
  /** Token-2022's transfer fee: what arrives is less than what was sent. */
  transferFee: boolean;
};

const KNOWN = new Map<string, MintFacts>();

/** Facts for each coin, in the order asked. Null: no such coin on this chain.
 *  Throws when the chain cannot be asked. */
export async function readMints(
  connection: Connection,
  mints: string[]
): Promise<Array<MintFacts | null>> {
  const missing = [...new Set(mints)].filter((m) => !KNOWN.has(m));
  if (missing.length > 0) {
    const keys = missing.map((m) => new PublicKey(m));
    const infos = await connection.getMultipleAccountsInfo(keys, "confirmed");
    infos.forEach((info, i) => {
      const program = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].find((p) => info?.owner.equals(p));
      if (!info || !program) return;
      try {
        const mint = unpackMint(keys[i], info, program);
        KNOWN.set(missing[i], {
          mint: keys[i],
          program,
          decimals: mint.decimals,
          transferFee: getExtensionTypes(mint.tlvData).includes(ExtensionType.TransferFeeConfig),
        });
      } catch {
        // A token account, or something else of that program's: not a coin.
      }
    });
  }
  return mints.map((m) => KNOWN.get(m) ?? null);
}

/** The owner's account for a coin. A Sigma address may be off the curve, and
 *  the strict form throws on those. */
export function accountFor(coin: MintFacts, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(coin.mint, owner, true, coin.program);
}
