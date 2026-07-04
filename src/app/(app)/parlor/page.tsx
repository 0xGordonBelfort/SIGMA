// /parlor → /leaderboard. The Points Parlor was consolidated into the
// Diamond Leaderboard page (halving countdown + standing + podium +
// playbook/store all live there now). The consolidation is final, so
// this is a permanent (308) server redirect — browsers/crawlers may
// cache the move, and old bookmarks, shared links, and any stale
// in-app references keep working.
import { permanentRedirect } from "next/navigation";

export default function ParlorPage() {
  permanentRedirect("/leaderboard");
}
