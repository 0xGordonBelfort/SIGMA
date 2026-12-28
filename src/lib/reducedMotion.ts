// Whether the reader has asked their phone for less motion: for useSyncExternalStore
// (subscribeReduced, reducedNow, reducedOnServer), or read once (reducedNow).

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

export function subscribeReduced(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(REDUCED_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
export const reducedNow = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia(REDUCED_QUERY).matches;
export const reducedOnServer = () => false;
