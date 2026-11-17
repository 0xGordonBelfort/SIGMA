// The share list's rule, as a pure function — what `update_fee_shares_v2`
// will accept, decided before anything is signed.
//
// ISOMORPHIC (`@solana/web3.js` for the address parse only; no RPC, no React).
// The share screen runs it on every keystroke and the hook runs it again
// before the prompt; the program runs its own copy regardless
// (programs/sigma-fee-sharing/src/math.rs `validate_shares`), so this is the
// creator's early answer, never the authority.
//
// WHY IT IS STRICTER THAN THE PROGRAM IN ONE PLACE: the program takes any
// 32-byte address that is not on its forbidden list and then checks the
// ACCOUNT (System-owned, not executable, funded). An off-curve address has no
// private key: it is a program-derived address, and whether anybody can move
// SOL out of it depends entirely on the program it was derived under. For a
// multisig vault the answer is yes — its members sign through the multisig
// program, and the chain accepts such an account as a shareholder. For a
// token account's address, or a PDA no program will ever sign for, the
// answer is no, and a share written there is unreachable for good, because
// the list cannot be written a second time.
//
// This module cannot tell those apart, so it does not pretend to. An
// off-curve address is refused UNLESS its row carries the creator's explicit
// acknowledgement (`programControlled`) that it is a program-controlled
// account they have checked. The acknowledgement never widens the forbidden
// list (the config, its vaults, the programs — refused first, whatever the
// row says), and the chain read before the prompt still requires a funded,
// System-owned, non-executable account, which a token account, an uncreated
// PDA and a program all fail.

import { PublicKey } from "@solana/web3.js";
import { MAX_CONFIGURABLE_SHAREHOLDERS, SHARE_BPS_TOTAL } from "./constants";

/** What an off-curve address is told (after "Shareholder N: "). It states
 *  only what is known: the address is not a key anyone signs with. Whether
 *  its share could be withdrawn depends on the program behind it, which is
 *  why the row can be acknowledged rather than only corrected. */
export const SHARE_ADDRESS_NOT_A_WALLET_SENTENCE =
  "this is not an ordinary wallet address — no private key signs for it. It is an account controlled by a program " +
  "(a multisig vault, for example) or a token account's address. Sigma cannot check that anyone can move SOL out of it, " +
  "and the list cannot be changed once it is locked. Use the recipient's own wallet address, or confirm below that it is " +
  "a program-controlled account you have checked.";

/** The acknowledgement a row must carry for an off-curve address — the share
 *  screen's checkbox label, word for word. */
export const SHARE_PROGRAM_CONTROLLED_ACK_LABEL =
  "This address is a program-controlled account, such as a multisig vault, and I have checked that the people behind it " +
  "can move SOL out of it. I understand Sigma cannot verify this, that a share paid to an account nobody can move funds " +
  "out of is lost for good, and that the list cannot be changed after it is locked.";

/** True when `address` parses and is off-curve — the rows the acknowledgement
 *  applies to. */
export function isOffCurveAddress(address: string): boolean {
  try {
    return !PublicKey.isOnCurve(new PublicKey(address.trim()).toBytes());
  } catch {
    return false;
  }
}

/** What a list longer than the cap is told — by the list rule, by the hook
 *  and by the share screen when such a list is pasted. One sentence, no way
 *  around it offered: there is none. */
export function shareListTooLongSentence(count: number): string {
  return (
    `A share list can hold at most ${MAX_CONFIGURABLE_SHAREHOLDERS} wallets, and this one has ${count}. ` +
    `Remove ${count - MAX_CONFIGURABLE_SHAREHOLDERS === 1 ? "one" : count - MAX_CONFIGURABLE_SHAREHOLDERS} or combine shares; ` +
    "a longer list cannot be set up here."
  );
}

/** One row as the share screen holds it: whatever was typed, unparsed. */
export interface ShareListInput {
  address: string;
  shareBps: number;
  /** The creator's explicit acknowledgement, for THIS row's address, that it
   *  is a program-controlled account (a multisig vault, for example) whose
   *  controllers can move SOL out of it. Only consulted for an off-curve
   *  address; an ordinary wallet address ignores it. The share screen clears
   *  it whenever the row's address changes. */
  programControlled?: boolean;
}

/** A row that passed: the parsed address and its share. */
export interface ValidShareholder {
  address: PublicKey;
  shareBps: number;
}

export type ShareListRefusalCode =
  /** No rows, or more than MAX_CONFIGURABLE_SHAREHOLDERS. */
  | "SHARE_COUNT"
  /** Not a base58 Solana address. */
  | "SHARE_ADDRESS_INVALID"
  /** An off-curve (program-derived) address without the row's
   *  acknowledgement. The one refusal a row can lift: see
   *  `ShareListInput.programControlled`. */
  | "SHARE_ADDRESS_NOT_A_WALLET"
  /** The config, one of its fee vaults, or a program. */
  | "SHARE_ADDRESS_FORBIDDEN"
  /** The same address on two rows. */
  | "SHARE_DUPLICATE"
  /** Not a whole number, or not above zero. */
  | "SHARE_BPS_INVALID"
  /** The shares do not add up to the whole. */
  | "SHARE_SUM";

export interface ShareListRefusal {
  code: ShareListRefusalCode;
  /** The row the refusal is about; absent for a refusal about the whole list
   *  (the count, the sum). */
  index?: number;
  message: string;
}

export type ShareListValidation =
  | { ok: true; shareholders: ValidShareholder[]; totalBps: number }
  | { ok: false; refusals: ShareListRefusal[]; totalBps: number };

/** The running total of whatever rows carry a usable share — the "N of the
 *  whole" readout, valid list or not. */
export function shareListTotalBps(list: readonly ShareListInput[]): number {
  return list.reduce((sum, row) => sum + (isWholeShare(row.shareBps) ? row.shareBps : 0), 0);
}

function isWholeShare(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= SHARE_BPS_TOTAL;
}

/** Shares are stored in hundredths of a percent; say them as percent. */
function pct(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Every reason `list` cannot be locked, one refusal per fault, in row order
 * with the whole-list faults last — or the parsed list when there is none.
 *
 * The rules, each mirroring the program unless noted:
 *   • one to MAX_CONFIGURABLE_SHAREHOLDERS rows — seven. STRICTER than the
 *     program, which accepts ten: a list written through Sigma is set up and
 *     locked in ONE transaction, and seven is what always fits (constants.ts).
 *     A longer list is refused whole, never trimmed and never split in two;
 *   • every address a valid base58 Solana address, not on `forbidden`, and
 *     ON-CURVE unless the row acknowledges a program-controlled account
 *     (stricter than the program — see the header);
 *   • no address twice;
 *   • every share a whole number above zero;
 *   • the shares sum to exactly SHARE_BPS_TOTAL.
 *
 * `forbidden` is the base58 list the program refuses for this mint
 * (pda.ts `forbiddenShareholderAddresses`). It is a parameter so this module
 * stays free of program ids and can be executed by a gate with none set.
 *
 * NOT checked here, because it needs the chain: that each address is an
 * existing, funded, System-owned wallet. The hook reads that before the
 * prompt (ShareholderNotFundedWallet is the program's refusal).
 */
export function validateShareList(
  list: readonly ShareListInput[],
  opts: { forbidden?: readonly string[] } = {}
): ShareListValidation {
  const refusals: ShareListRefusal[] = [];
  const totalBps = shareListTotalBps(list);

  if (list.length < 1 || list.length > MAX_CONFIGURABLE_SHAREHOLDERS) {
    refusals.push({
      code: "SHARE_COUNT",
      message: list.length < 1 ? "Add at least one shareholder." : shareListTooLongSentence(list.length),
    });
  }

  const forbidden = new Set(opts.forbidden ?? []);
  const seen = new Map<string, number>();
  const shareholders: ValidShareholder[] = [];

  list.forEach((row, index) => {
    const n = index + 1;
    const typed = (row.address ?? "").trim();
    let address: PublicKey | null = null;
    try {
      // The shape test first: `new PublicKey` accepts any string that decodes
      // to 32 bytes or fewer and left-pads it, so a truncated paste would
      // parse as a different, valid-looking address.
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(typed)) {
        const pk = new PublicKey(typed);
        if (pk.toBase58() === typed) address = pk;
      }
    } catch {
      address = null;
    }

    if (!address) {
      refusals.push({
        code: "SHARE_ADDRESS_INVALID",
        index,
        message: typed ? `Shareholder ${n}: that is not a valid Solana address.` : `Shareholder ${n}: enter a wallet address.`,
      });
    } else if (forbidden.has(typed)) {
      refusals.push({
        code: "SHARE_ADDRESS_FORBIDDEN",
        index,
        message: `Shareholder ${n}: that address is the fee sharing config, one of its vaults or a program — it cannot hold a share.`,
      });
    } else if (!PublicKey.isOnCurve(address.toBytes()) && row.programControlled !== true) {
      refusals.push({
        code: "SHARE_ADDRESS_NOT_A_WALLET",
        index,
        message: `Shareholder ${n}: ${SHARE_ADDRESS_NOT_A_WALLET_SENTENCE}`,
      });
    } else {
      const first = seen.get(typed);
      if (first !== undefined) {
        refusals.push({
          code: "SHARE_DUPLICATE",
          index,
          message: `Shareholder ${n}: this address is already shareholder ${first + 1}. Each wallet appears once; combine their shares.`,
        });
      } else {
        seen.set(typed, index);
      }
    }

    if (!isWholeShare(row.shareBps)) {
      // A share above the whole is its own fault, said plainly: "must be
      // above zero" is the wrong sentence for 150%. Same code — the row is
      // still not a usable share and still drops out of the running total.
      const overWhole =
        typeof row.shareBps === "number" && Number.isFinite(row.shareBps) && row.shareBps > SHARE_BPS_TOTAL;
      refusals.push({
        code: "SHARE_BPS_INVALID",
        index,
        message: overWhole
          ? `Shareholder ${n}: a single share cannot be more than ${pct(SHARE_BPS_TOTAL)}%.`
          : `Shareholder ${n}: the share must be above zero, in steps of one hundredth of a percent.`,
      });
    }

    if (address && isWholeShare(row.shareBps)) shareholders.push({ address, shareBps: row.shareBps });
  });

  if (list.length > 0 && totalBps !== SHARE_BPS_TOTAL) {
    const off = Math.abs(SHARE_BPS_TOTAL - totalBps);
    refusals.push({
      code: "SHARE_SUM",
      message:
        `The shares must add up to exactly ${pct(SHARE_BPS_TOTAL)}%: they add up to ${pct(totalBps)}%, ` +
        `${pct(off)}% ${totalBps < SHARE_BPS_TOTAL ? "short" : "over"}.`,
    });
  }

  if (refusals.length > 0) return { ok: false, refusals, totalBps };
  return { ok: true, shareholders, totalBps };
}
