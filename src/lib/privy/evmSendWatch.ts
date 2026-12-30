/**
 * Privy sending one EVM transaction itself, watched. That is the case where Sigma
 * pays the network (`sponsor`): its server signs and sends, and no signed bytes ever
 * come back. Everything else is signed by the wallet and sent from here
 * (quietSend.ts), which knows by itself whether anything went out.
 *
 * `sendTransaction` says only that it failed. Privy's own events say how far it got,
 * which is what decides whether "nothing was sent" is true. What fires without its
 * screen, read from react-auth 3.25.0 (evmSendWatch.check.ts holds the version, so an
 * upgrade has to look again):
 *   · refused before it was tried    one onError
 *   · tried, and no hash came back   two onError
 *   · sent                           two onSuccess with the one hash
 * With its screen, which the app has switched off, closing it fired one more of
 * whichever it ended as, and a Retry button could send twice. The counts are read the
 * same way for both.
 *
 * If another send's events ever reached a watch they could only raise its counts,
 * which makes its caller more careful, never less.
 */

export interface EvmSendReport {
  /** After a failure: tries that came back without a hash, any of which may have gone
   *  out. 0 = nothing was sent. Absent when nobody can say. */
  failed?: number;
  /** After a hash: another try went out too (a second hash, or a second one that got
   *  no answer), so this hash is not the whole story. */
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
