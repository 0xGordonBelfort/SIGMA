// THE PHONE'S OWN BACK IN A LIVE ROOM. Founder, 2026-12-28: "the back button inside a live room
// must always route to [the DEX], not home, because the design intent is trading while live."
// So a room on the screen has an entry of its own in the history, over the page it was entered
// from. Back leads off it, and the front page (feed/FeedTabs) answers as below and is on it
// again. The entry goes when the room is left.

import { showUnder } from "./openRoom";

/** Whether the history stands on it. (The composer's own entry copies the one it is over.) */
export function onRoomEntry(): boolean {
  const state = window.history.state as { sigmaRoom?: boolean; sigmaComposerGuard?: boolean } | null;
  return state?.sigmaRoom === true && !state.sigmaComposerGuard;
}

export function addRoomEntry(url: URL) {
  if (window.location.pathname !== "/feed" || onRoomEntry()) return;
  const { history } = window;
  // The timeline finds its own place again (FeedTabs). On the way through the entry below, the
  // browser would move the DEX to that place.
  history.scrollRestoration = "manual";
  // The router adds its own state to it.
  history.pushState({ sigmaRoom: true }, "", url);
  history.scrollRestoration = "auto";
}

/** A drawer or a page stands over the room. (The side menu waits beside the screen.) */
const covered = () =>
  [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some((over) => {
    const { left, right, width } = over.getBoundingClientRect();
    return width > 0 && right > 0 && left < window.innerWidth;
  });

/** What is open over the room closes, one thing at a time. Then its tabs give way to the DEX,
 *  the video staying up, and from there Back leads nowhere else. */
function step() {
  const over = covered();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  if (!over) showUnder("dex");
}

/** Off the room's entry and on the way onto it again: when, and whether from the one under it. */
let way: { since: number; under: boolean } | null = null;
const WAY_MS = 1000;

/** The history has moved while a room is on the screen. */
export function backInRoom({ timeStamp }: Event) {
  const { history } = window;
  // Safari may go back over more than one entry, and the way forward leads over them again.
  const onTheWay = way !== null && timeStamp - way.since < WAY_MS;
  // The next after the one under it is the room's, also where the router has taken its mark off
  // it (it does when the page is read again, as after a post is deleted).
  if (onTheWay && way?.under && !onRoomEntry()) history.replaceState({ ...history.state, sigmaRoom: true }, "");
  if (onRoomEntry()) {
    way = null;
    return;
  }
  if (!onTheWay) step();
  way = { since: performance.now(), under: history.scrollRestoration === "manual" };
  history.forward();
}
