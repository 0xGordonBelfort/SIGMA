// ─────────────────────────────────────────────────────────────────────
//  /live-spaces-bench — Live Spaces design + role-gating bench
// ─────────────────────────────────────────────────────────────────────
//
// A dev-only review surface for the REAL Live Room v2. It mounts the actual
// production component (`NewLiveRoomPreview`, the same one LiveRoomController
// mounts app-wide) — never a lookalike — and remounts it with different props
// so a reviewer can see what each viewer role genuinely gets.
//
// This route is a SECOND PORT, not a second build: the dev servers on :3050
// and :3060 run the same code, so this page renders identically on BOTH.
// It hard-404s outside `next dev` (same guard as /preview and
// /onboarding/preview), so nothing here can reach a production surface.
//
// MOCK DATA: the room identity fixtures below (bench host profile, room
// titles, listener counts) are supplied DIRECTLY as props to the room, the
// way /preview supplies its columns — never via the global
// NEXT_PUBLIC_DEMO_MODE flag, which stays at 0. Because the route 404s
// outside development, a fixture here cannot leak into a real surface.
//
// NOTE on what this bench CANNOT populate: the room's own stage furniture
// (the seeded co-host, speaker, listeners and pending speak-requests) lives
// INSIDE NewLiveRoomPreview behind `DEMO_MODE`, and the component exposes no
// prop for it. With NEXT_PUBLIC_DEMO_MODE=0 the stage renders empty here.
// That is the room's real empty state, not a bench bug — flipping the founder's
// one env var populates it.
//
// OVERLAYS. Everything overlay-shaped IS drivable from here:
//   · linked ⇄ not-linked runs through the room's `tokenState` prop, so the
//     token top bar / bonding + ATH bar / chart can be reviewed in the EMBEDDED
//     mount (the shape the dock and modal use) for every viewer role;
//   · the branded overlay Presets are filled from the rail's Overlay bench,
//     which writes the same localStorage store the create-a-space form writes;
//   · an inbound Super Chat (→ the overlay banner) fires from the rail.
// None of that grants a viewer anything: applying an overlay is still the
// host-gated in-room ⋯ → Overlays menu, and every gate in gatingMatrix.ts is
// unchanged.

import { notFound } from "next/navigation";
import { Orbitron } from "next/font/google";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import type { PreviewCurrentUser } from "@/components/liveroom/NewLiveRoomPreview";
import { LiveSpacesBench } from "./LiveSpacesBench";
import { BENCH_HOST } from "./benchFixtures";

// Same ticker font the /liveroom-v2-preview route supplies — the top bar's
// $ticker reads the `--font-ticker` variable, so without it the linked-token
// view renders in the fallback face.
const tickerFont = Orbitron({
  subsets: ["latin"],
  weight: ["700", "800"],
  variable: "--font-ticker",
  display: "swap",
});

export const metadata = {
  title: "Live Spaces — Design, Overlay & Role-Gating Bench",
};

export default async function LiveSpacesBenchPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  // Best-effort: use the signed-in profile as the bench host so the review
  // shows a real avatar/handle/badges. This is a sessionless dev surface most
  // of the time, so any auth/DB hiccup falls back to the bench fixture rather
  // than failing the page.
  let currentUser: PreviewCurrentUser | null = null;
  try {
    const user = await getCurrentUser();
    if (user) {
      currentUser = {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        badges: await getBadgesForUser(user.id).catch(() => []),
      };
    }
  } catch {
    /* sessionless dev bench — fall through to the fixture host */
  }

  return (
    <div className={tickerFont.variable}>
      <LiveSpacesBench currentUser={currentUser ?? BENCH_HOST} />
    </div>
  );
}
