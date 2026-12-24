/**
 * Privy's Approve screen, watched while one EVM send is on it.
 *
 * `sendTransaction` settles when the person CLOSES that screen, and says only
 * the last thing that happened there. The screen has a Retry button, so more
 * can have happened: confirm, the answer is lost, Retry, close, and the promise
 * rejects with "The user rejected the request" although the first confirm may
 * have sent the transaction. Privy's own events say how often the person
 * confirmed, which is what decides whether "nothing was sent" is true.
 *
 * What fires, read from react-auth 3.25.0 (evmSendWatch.check.ts holds the
 * version, so an upgrade has to look again):
 *   · a confirm that gets no hash back   one onError
 *   · a confirm that gets a hash back    one onSuccess with that hash
 *   · closing the screen                 one more of whichever it ends as
 * Retry never forgets a hash, so a rejection means no confirm got one back, and
 * closing after two hashes resolves with the last.
 *
 * One Approve screen is up at a time. If another send's events ever reached a
 * watch they could only raise its counts, which makes its caller more careful,
 * never less.
 */

export interface EvmSendReport {
  /** After a rejection: confirms that came back without a hash. 0 = the person
   *  never confirmed, so nothing was signed or sent. Absent when Privy fired
   *  nothing at all, which is not the same as knowing it was 0. */
  failed?: number;
  /** After a hash: another confirm went out too (a second hash, or a second try
   *  that got no answer), so this hash is not the whole story. */
  another?: boolean;
}

interface Tally {
  hashes: Set<string>;
  errors: number;
  /** Failed tries that came after a hash was already in hand. */
  errorsAfterHash: number;
}

export function createEvmSendWatch() {
  const open = new Set<Tally>();
  return {
    /** For `useSendTransaction`. One object for the life of the page: Privy
     *  registers it again whenever its identity changes. */
    events: {
      onSuccess: (sent: { hash: string }) => {
        for (const t of open) t.hashes.add(String(sent?.hash).toLowerCase());
      },
      onError: () => {
        for (const t of open) {
          t.errors += 1;
          if (t.hashes.size > 0) t.errorsAfterHash += 1;
        }
      },
    },

    /** Run one send and write what the events said into `report`. */
    async follow<T>(report: EvmSendReport | undefined, send: () => Promise<T>): Promise<T> {
      const t: Tally = { hashes: new Set(), errors: 0, errorsAfterHash: 0 };
      open.add(t);
      try {
        const sent = await send();
        if (report && (t.hashes.size > 1 || t.errorsAfterHash > 0)) report.another = true;
        return sent;
      } catch (e) {
        if (report && t.errors > 0) report.failed = t.errors - 1 + t.hashes.size;
        throw e;
      } finally {
        open.delete(t);
      }
    },
  };
}
