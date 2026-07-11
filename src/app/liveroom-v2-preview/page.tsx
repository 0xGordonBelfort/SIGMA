// Live Room v2 preview — a no-auth route (OUTSIDE the (app) group) that
// renders the new <NewLiveRoomPreview/> centered on a near-black page.
// The root app/layout.tsx already provides globals.css + the ink/green
// Tailwind theme, so the copied chrome renders with full fidelity here.

import { NewLiveRoomPreview } from "@/components/liveroom/NewLiveRoomPreview";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import { Orbitron } from "next/font/google";

// Wide, thick, techy ticker font whose `$` sits at cap-height — so it
// matches the letters of SIGMA with no manual per-glyph sizing. Exposed as
// the `--font-ticker` CSS variable that the top-bar ticker reads.
const tickerFont = Orbitron({
  subsets: ["latin"],
  weight: ["700", "800"],
  variable: "--font-ticker",
  display: "swap",
});

export const metadata = {
  title: "Live Room v2 — Preview",
};

export default async function LiveRoomV2PreviewPage() {
  // Pull the signed-in user's REAL profile (avatar, @handle, badges) so the
  // preview's Host — both the top-left identity AND the Host tile in the
  // speaker grid — is the actual logged-in person, not mock data. This page
  // is a server component, so it can read the session cookie even though it
  // lives outside the (app) auth group. When nobody is logged in, currentUser
  // is null and <NewLiveRoomPreview/> falls back to its mock host.
  const user = await getCurrentUser();
  const currentUser = user
    ? {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        badges: await getBadgesForUser(user.id),
      }
    : null;

  return (
    <main
      className={`${tickerFont.variable} min-h-screen w-full flex items-center justify-center py-8 px-4`}
      style={{ background: "#0b0b0b" }}
    >
      <NewLiveRoomPreview currentUser={currentUser} />
    </main>
  );
}
