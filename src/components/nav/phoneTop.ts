/** The pages that draw their own top on a phone, from the very edge of the
 *  screen: the homepage, Swap and pools, the marketplace, the leaderboard, the alerts, and a
 *  profile (not the pages behind either); a conversation, a frat's room and its page, Go Live
 *  and the live rooms' list, Settings, Clips, a token's community and a collection. The app's
 *  top bar stands down there, and with it the room kept clear for it. */
const OWN_TOP = new Set(["/feed", "/swap", "/diamonds", "/leaderboard", "/notifications", "/streams", "/streams/new", "/settings", "/settings/wallet", "/settings/privacy", "/clips"]);

export function drawsOwnPhoneTop(pathname: string | null | undefined): boolean {
  const at = pathname ?? "";
  return OWN_TOP.has(at) || /^\/(profile|messages|c|collections|sq)\/[^/]+$/.test(at) || /^\/sq\/[^/]+\/profile$/.test(at);
}

/** The pages whose own controls stand along the bottom of the screen, where the phone's bar
 *  would: a live room, its composer and its edit form, and what is written in, a conversation
 *  and a frat's room. */
export function ownsBottomStrip(pathname: string | null | undefined): boolean {
  const seg = (pathname ?? "").split("/");
  if (seg[1] === "messages" || seg[1] === "sq") return seg.length === 3 && seg[2] !== "";
  return seg[1] === "streams" && seg.length > 2 && (seg[2] === "test-audio-space" || seg[2] === "new" || seg.length > 3);
}
