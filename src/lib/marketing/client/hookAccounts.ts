// The paper-hands transfer hook's accounts, for every client transfer of a
// hooked launch mint — spec §7.2.
//
// ISOMORPHIC (`@solana/web3.js` + `@solana/spl-token` only; no window, no
// React): useSigma, useSigmaDex, the marketing claim and the sell-path tax
// prepay all go through here, and scripts import it under Node.
//
// WHY EVERY TRANSFER NEEDS THIS. A Token-2022 mint with the TransferHook
// extension makes Token-2022 CPI the hook program on EVERY transfer_checked,
// and the hook's own accounts (the Allocation, the source owner's row, the
// hook program, the validation account) must already be in the instruction
// that performs the transfer — Token-2022 forwards what it was given, it
// cannot fetch. The programs pass their `remaining_accounts` straight through
// (launchpad `transfer_launch_token`, DEX `transfer_pool_token`, marketing
// `claim` / `sweep` / `pay_paper_hands_tax`), so the client appends the
// resolved list after the named accounts. A hooked instruction sent without
// them fails inside Token-2022 with an error that names none of this.
//
// The mint's owner and its hook are IMMUTABLE facts (a mint never changes
// programs, and the hook's authority is None so its program id cannot be
// re-pointed), so both are read once per mint and cached for the session.

import {
  type AccountInfo,
  Connection,
  PublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  getTransferHook,
  unpackMint,
} from "@solana/spl-token";
import {
  PaperhandsProgramNotConfiguredError,
  isPaperhandsProgramConfigured,
  paperhandsProgramId,
} from "@/lib/marketing/pda";

/* ── What a client needs to know about a mint before moving it ───────── */

export interface MintTransferInfo {
  /** The program that owns the mint: TOKEN_PROGRAM_ID or TOKEN_2022_PROGRAM_ID.
   *  Every ATA derivation and every `token_program` slot must use this. */
  tokenProgram: PublicKey;
  /** True when the mint carries the TransferHook extension pointing at
   *  Sigma's paper-hands program. False for legacy mints, hook-less
   *  Token-2022 mints, and mints hooked by any OTHER program. */
  hooked: boolean;
  /** The hook program on the mint, whatever it is, or null. Exposed so a
   *  caller can refuse a foreign hook explicitly instead of sending a
   *  transfer that fails inside Token-2022. */
  hookProgram: PublicKey | null;
  decimals: number;
}

export class MintNotFoundError extends Error {
  code = "MINT_NOT_FOUND" as const;
  constructor(mint: PublicKey) {
    super(`Mint ${mint.toBase58()} does not exist on this cluster.`);
    this.name = "MintNotFoundError";
  }
}

export class NotAMintError extends Error {
  code = "NOT_A_MINT" as const;
  constructor(mint: PublicKey, owner: PublicKey) {
    super(`${mint.toBase58()} is owned by ${owner.toBase58()}, not a token program.`);
    this.name = "NotAMintError";
  }
}

/** The resolver found no validation account to read. The mint is hooked (the
 *  mint read said so), so the account exists — this RPC node has not seen the
 *  launch slot yet, or served a stale confirmed view. Thrown instead of
 *  sending a hooked transfer with no hook accounts, which fails inside
 *  Token-2022 after the wallet prompt with an error naming none of this. */
export class HookAccountsUnavailableError extends Error {
  code = "HOOK_ACCOUNTS_UNAVAILABLE" as const;
  constructor(mint: PublicKey) {
    super(
      `The paper-hands validation account for ${mint.toBase58()} is not visible on this RPC node yet; retry in a moment.`
    );
    this.name = "HookAccountsUnavailableError";
  }
}

/** Decode a mint account already fetched by the caller. Throws NotAMintError
 *  when the owner is neither token program — a wrong address must not be
 *  read as "legacy, no hook" and go on to build a transfer. */
export function mintTransferInfoFromAccount(
  mint: PublicKey,
  info: AccountInfo<Buffer>
): MintTransferInfo {
  if (info.owner.equals(TOKEN_PROGRAM_ID)) {
    // Legacy SPL Token has no extensions, so there is nothing to parse
    // beyond the decimals byte at offset 44 of the fixed 82-byte layout.
    return { tokenProgram: TOKEN_PROGRAM_ID, hooked: false, hookProgram: null, decimals: info.data[44]! };
  }
  if (!info.owner.equals(TOKEN_2022_PROGRAM_ID)) throw new NotAMintError(mint, info.owner);
  const state = unpackMint(mint, info, TOKEN_2022_PROGRAM_ID);
  const hook = getTransferHook(state);
  const hookProgram = hook && !hook.programId.equals(PublicKey.default) ? hook.programId : null;
  const hooked =
    hookProgram !== null && isPaperhandsProgramConfigured() && hookProgram.equals(paperhandsProgramId());
  return { tokenProgram: TOKEN_2022_PROGRAM_ID, hooked, hookProgram, decimals: state.decimals };
}

const mintInfoCache = new Map<string, MintTransferInfo>();

/** Owner + hook + decimals for `mint`, cached after the first read (both
 *  facts are immutable, see the header). Throws MintNotFoundError when the
 *  account is absent — the callers were about to move this mint, and a
 *  transfer of a mint that does not exist fails on chain anyway. */
export async function readMintTransferInfo(
  connection: Connection,
  mint: PublicKey
): Promise<MintTransferInfo> {
  const key = mint.toBase58();
  const cached = mintInfoCache.get(key);
  if (cached) return cached;
  const info = await connection.getAccountInfo(mint, "confirmed");
  if (!info) throw new MintNotFoundError(mint);
  const decoded = mintTransferInfoFromAccount(mint, info);
  mintInfoCache.set(key, decoded);
  return decoded;
}

/** True when `mint` carries Sigma's paper-hands hook. False for a legacy
 *  mint, a hook-less Token-2022 mint, or a mint that does not exist. */
export async function isPaperHandsMint(connection: Connection, mint: PublicKey): Promise<boolean> {
  try {
    return (await readMintTransferInfo(connection, mint)).hooked;
  } catch (e) {
    if (e instanceof MintNotFoundError) return false;
    throw e;
  }
}

/* ── Appending the hook's accounts ───────────────────────────────────── */

/**
 * Resolve and append the paper-hands hook's accounts to `ix` for the transfer
 * `source → destination` authorised by `owner`, in place, and return `ix`.
 *
 * Reads the validation account over RPC (`addExtraAccountMetasForExecute`)
 * so the list is whatever the hook program declared, not a copy kept here.
 * `source`, `mint`, `destination` and `owner` must already be named in
 * `ix.keys` — the resolver checks, because the hook's seeds reference them
 * by position in the Execute instruction it reconstructs.
 *
 * The amount passed to the resolver is 0: the hook's seeds do not depend on
 * it (the row is keyed by the SOURCE OWNER, read from the source account's
 * bytes 32..64), and the real amount travels in the transfer itself.
 */
export async function appendHookAccounts(
  connection: Connection,
  ix: TransactionInstruction,
  mint: PublicKey,
  source: PublicKey,
  destination: PublicKey,
  owner: PublicKey
): Promise<TransactionInstruction> {
  if (!isPaperhandsProgramConfigured()) throw new PaperhandsProgramNotConfiguredError();
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(
    connection,
    ix,
    paperhandsProgramId(),
    source,
    mint,
    destination,
    owner,
    0n,
    "confirmed"
  );
  // spl-token returns SILENTLY when getAccountInfo(validation account) is
  // null (a lagging node), leaving the instruction untouched. Not a fixed
  // "+4" — that would be a second copy of the hook's declaration, which the
  // resolver exists to avoid — just "something was appended".
  if (ix.keys.length === before) throw new HookAccountsUnavailableError(mint);
  return ix;
}

// There is deliberately NO offline (RPC-free) copy of the hook's account list
// here. One existed for the atomic first buy appended to
// `create_launch_marketing`, where nothing existed yet for the resolver to
// read — but that transaction cannot be sent at all (the hooked launch plus a
// buy serializes to 1,246 bytes against the 1,232-byte legacy limit), so the
// first buy on a marketing launch is now a second transaction, sent after
// the launch confirms, when the resolver can see every account. A hand-kept
// list drifts the first time `initialize_extra_account_metas` changes; the
// resolver cannot.
