// Naming the program that failed a transaction — from its LOGS, never from
// the error code alone.
//
// ISOMORPHIC and dependency-free: string parsing over the log lines web3.js
// hands back (SendTransactionError.transactionLogs on a preflight failure,
// meta.logMessages on a fetched transaction). Both senders (useSigma's
// sendInstructions, useSigmaDex's sendDexTx) attach the result to the TxError
// they throw, and describeTxError.ts turns it into a sentence.
//
// WHY THE CODE ALONE IS NOT ENOUGH. Anchor custom errors are numbered from
// 6000 in EVERY program, so `{"InstructionError":[2,{"Custom":6004}]}` is
// EmptyPool on the DEX, AlreadyGraduated on the launchpad and PaperHandsTaxDue
// on the hook — and the hook's error is raised inside a Token-2022 CPI under a
// DEX or launchpad instruction, so the instruction index points at the wrong
// program too. The logs name the frame that failed; nothing else does.
//
// WHICH LINE. Solana logs a `Program <id> failed: ...` line for every frame
// that unwinds, innermost FIRST: the hook fails, then Token-2022 "fails" with
// the same code, then the DEX. The FIRST such line is the program that raised
// the error; the last is only the outermost caller echoing it.

export interface ProgramError {
  /** Base58 id of the program whose frame raised the error. */
  programId: string;
  /** The custom error code as the runtime reports it (Anchor: 6000 + index). */
  code: number;
  /** Anchor's error name when its `Error Code:` log line precedes the failure
   *  with the same number; absent for non-Anchor programs (Token-2022). */
  name?: string;
}

const FAILED_RE = /^Program (\w{32,44}) failed: custom program error: 0x([0-9a-fA-F]+)/;
const ANCHOR_RE = /Error Code: (\w+)\. Error Number: (\d+)\./;

/** The raising program and code from a failed transaction's logs, or null
 *  when no frame failed with a custom error (a compute-budget exhaustion, an
 *  InsufficientFundsForRent, a missing signature — none of those are a
 *  program's own error and none should be looked up as one). */
export function parseProgramErrorFromLogs(logs: readonly string[] | undefined | null): ProgramError | null {
  if (!logs) return null;
  let lastAnchor: { name: string; number: number } | null = null;
  for (const line of logs) {
    const anchor = ANCHOR_RE.exec(line);
    if (anchor) {
      lastAnchor = { name: anchor[1]!, number: Number(anchor[2]) };
      continue;
    }
    const failed = FAILED_RE.exec(line);
    if (!failed) continue;
    const code = parseInt(failed[2]!, 16);
    return {
      programId: failed[1]!,
      code,
      ...(lastAnchor && lastAnchor.number === code ? { name: lastAnchor.name } : {}),
    };
  }
  return null;
}

/** The log array a web3.js send/simulate error carries, when it carries one
 *  (`transactionLogs` on SendTransactionError; a skip-preflight send has
 *  none — the runtime never simulated). Shape-checked rather than
 *  instanceof-checked so a wrapped or re-thrown error still yields its logs. */
export function logsFromSendError(e: unknown): string[] | undefined {
  if (!e || typeof e !== "object") return undefined;
  const o = e as { transactionLogs?: unknown; logs?: unknown };
  const candidate = Array.isArray(o.transactionLogs)
    ? o.transactionLogs
    : Array.isArray(o.logs)
      ? o.logs
      : undefined;
  if (!candidate) return undefined;
  return candidate.filter((l): l is string => typeof l === "string");
}
