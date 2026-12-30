/** The pages that draw their own top on a phone, from the very edge of the
 *  screen: the homepage, Swap and pools, the marketplace, the leaderboard, the alerts, and a
 *  profile (not the pages behind either). The app's top bar stands down there, and with it
 *  the room kept clear for it. */
export function drawsOwnPhoneTop(pathname: string | null | undefined): boolean {
  return pathname === "/feed" || pathname === "/swap" || pathname === "/diamonds" || pathname === "/leaderboard" || pathname === "/notifications" || /^\/profile\/[^/]+$/.test(pathname ?? "");
}
