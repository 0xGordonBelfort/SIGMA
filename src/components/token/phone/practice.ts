const KEY = "sigma:practice";

/** DEVELOPMENT ONLY: is this a practice run? On one, the whole buy flow is
 *  walked as it is built and nothing is sent at the end of it
 *  (usePhoneTrade.practiceTrade has the founder's words). It is asked for
 *  with `?practice=1` (the old `?tradeDone=buy` link asks too), kept for the
 *  browser so a walk survives moving between pages, and ended with
 *  `?practice=0`. The phone's door (public/phone.html, a local tool) asks for
 *  it. A production build never reads any of it. */
export function practiceOn(): boolean {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search);
  const asked = q.get("practice") ?? (q.get("tradeDone") === "buy" ? "1" : null);
  try {
    if (asked === "1") window.localStorage.setItem(KEY, "1");
    else if (asked === "0") window.localStorage.removeItem(KEY);
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return asked === "1";
  }
}
