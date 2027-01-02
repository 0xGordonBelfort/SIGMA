// How far somebody has read in each frat's room, kept on their device: the
// server has no such mark for a room. My Frats marks what came after it. Same
// storage discipline as ./store.

const KEY = "sigma:frat-seen:v1";

function all(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
  } catch {
    // Private mode, or a value nobody here wrote: nothing has been read.
    return {};
  }
}

/** `at`: the time of the newest message that was on the screen, as the server
 *  has it. */
export function markSeen(fratId: string, at: number): void {
  const marks = all();
  if (!(at > (marks[fratId] ?? 0))) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...marks, [fratId]: at }));
  } catch {
    /* private mode / quota: it stays marked as new. */
  }
}

/** Somebody else said something after that. */
export function isNew(fratId: string, last: { at: string; mine: boolean }): boolean {
  return !last.mine && Date.parse(last.at) > (all()[fratId] ?? 0);
}
