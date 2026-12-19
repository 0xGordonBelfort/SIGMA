// The cue heart's one client door to the CueHeart ledger (POST /api/cue-hearts),
// for the surfaces that keep their own heart state instead of mounting
// useCardEngagement. The rules are that hook's rules
// (src/components/cuecards/useCardEngagement.tsx), so a cue heart behaves the
// same wherever it is tapped:
//
//   200       saved. The number on screen is left alone: these surfaces show a
//             baseline plus the reader's own taps, and the ledger's raw total
//             would make it jump. The answer's count is not passed on.
//   401       signed out. The local heart stays exactly as tapped; nothing is
//             said.
//   429       one heart per subject per hour, or the flood limit: it was not
//             added again. The +1 comes off the numbers, the heart stays lit,
//             and the local stamp moves to the server's remaining window.
//   the rest  (any other status, or no answer at all): the +1 comes off, the
//             stamp is cleared so the tap can be retried, and the reader is
//             told.
//
// No React and no path alias in this file: tests/remediation runs it as it is,
// with a stand-in fetch and a stand-in store.

/** One hour: the app-wide heart window (the same value as /api/cue-hearts). */
export const HEART_COOLDOWN_MS = 60 * 60 * 1000;

/** Where a cue heart's last-award time is kept: the app-wide
 *  `sigma:heart:<id>` stamp useCardEngagement reads and writes. */
export function cueHeartKey(id: string): string {
  return `sigma:heart:${id}`;
}

/** The hook's sentence for a heart that was not saved. */
export const HEART_NOT_SAVED = "Couldn't save that heart — try again.";

/** The hook's sentence for a heart inside the hour, with the minutes left
 *  worded the way the hook words them. */
export function heartCooldownSentence(remainingMs: number): string {
  const mins = Math.ceil(remainingMs / 60_000);
  return `One heart per hour — come back soon. ${mins >= 1 ? `${mins}m` : "<1m"}`;
}

/** What the ledger said. `status` 0 means no answer arrived at all. */
export type CueHeartAnswer =
  | { outcome: "saved"; status: number }
  | { outcome: "signed-out"; status: 401 }
  | { outcome: "cooldown"; status: 429; remainingMs: number }
  | { outcome: "failed"; status: number };

export async function postCueHeart(
  id: string,
  fetchImpl: typeof fetch = fetch
): Promise<CueHeartAnswer> {
  let res: Response;
  try {
    res = await fetchImpl("/api/cue-hearts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
  } catch {
    return { outcome: "failed", status: 0 };
  }
  if (res.ok) return { outcome: "saved", status: res.status };
  if (res.status === 401) return { outcome: "signed-out", status: 401 };
  if (res.status === 429) {
    // Both 429s carry the window left. One that does not is read as the whole
    // hour, as the hook reads it.
    const data = (await res.json().catch(() => null)) as { remainingMs?: unknown } | null;
    const raw = data?.remainingMs;
    const remainingMs =
      typeof raw === "number" && Number.isFinite(raw)
        ? Math.min(HEART_COOLDOWN_MS, Math.max(0, raw))
        : HEART_COOLDOWN_MS;
    return { outcome: "cooldown", status: 429, remainingMs };
  }
  return { outcome: "failed", status: res.status };
}

/** What a surface does with the ledger's answer. */
export interface CueHeartVerdict {
  /** The tap was not recorded: take its +1 off the heart and diamond numbers. */
  undo: boolean;
  /** Whether the heart is still shown as given. */
  hearted: boolean;
  /** The local stamp after the answer: a time when it moved to the server's
   *  window, null when it was cleared, undefined when it stays as tapped. */
  stampAt: number | null | undefined;
  /** The sentence to toast, or null when nothing is said. */
  message: string | null;
}

export function cueHeartVerdict(
  answer: CueHeartAnswer,
  now: number = Date.now()
): CueHeartVerdict {
  switch (answer.outcome) {
    case "saved":
    case "signed-out":
      return { undo: false, hearted: true, stampAt: undefined, message: null };
    case "cooldown":
      return {
        undo: true,
        hearted: true,
        stampAt: now - (HEART_COOLDOWN_MS - answer.remainingMs),
        message: heartCooldownSentence(answer.remainingMs),
      };
    default:
      return { undo: true, hearted: false, stampAt: null, message: HEART_NOT_SAVED };
  }
}

/** The part of Storage a stamp needs. */
export interface HeartStampStore {
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStore(): HeartStampStore | null {
  try {
    return (globalThis as { localStorage?: HeartStampStore }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** Write a verdict's stamp: moved, cleared, or (undefined) left as tapped. */
export function applyHeartStamp(
  key: string,
  stampAt: number | null | undefined,
  store: HeartStampStore | null = browserStore()
): void {
  if (stampAt === undefined || !store) return;
  try {
    if (stampAt === null) store.removeItem(key);
    else store.setItem(key, String(stampAt));
  } catch {
    /* storage refused the write: the surface's own state still follows the verdict */
  }
}

/** Post a cue heart and settle its local stamp. The surface then applies the
 *  returned verdict to its own state (numbers, heart, toast). */
export async function saveCueHeart(
  id: string,
  deps: {
    fetchImpl?: typeof fetch;
    store?: HeartStampStore | null;
    now?: () => number;
  } = {}
): Promise<CueHeartVerdict> {
  const answer = await postCueHeart(id, deps.fetchImpl);
  const verdict = cueHeartVerdict(answer, (deps.now ?? Date.now)());
  applyHeartStamp(
    cueHeartKey(id),
    verdict.stampAt,
    deps.store === undefined ? browserStore() : deps.store
  );
  return verdict;
}
