/** The pages that draw their own top on a phone, from the very edge of the
 *  screen: the homepage, Swap and pools, and a profile (not the lists behind
 *  one). The app's top bar stands down there, and with it the room kept clear
 *  for it. */
export function drawsOwnPhoneTop(pathname: string | null | undefined): boolean {
  return pathname === "/feed" || pathname === "/swap" || /^\/profile\/[^/]+$/.test(pathname ?? "");
}
