import { notFound } from "next/navigation";
import { StreamRoom } from "@/components/stream/StreamRoom";
import { LiveStreamShell } from "@/components/stream/LiveStreamShell";
// SuperChatFab import removed — the in-room ActionBar's centered Σ
// is now the canonical Super Chat trigger inside live rooms.
import { loadStreamRoomData } from "@/lib/stream/loadStreamRoomData";

export const dynamic = "force-dynamic";

export default async function StreamPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // URL query params — the LaunchDetailModal's "Open in → Live
  // Studio / Voice Chat" bridge appends `?pinToken=<mint>&mode=
  // video|audio` so the destination room knows which token to
  // pin and which view mode to land in. The same params flow into
  // `loadStreamRoomData`, which is also used by the in-modal
  // EmbeddedLiveExperience so both render the room 1:1.
  searchParams: Promise<{
    pinToken?: string;
    mode?: string;
  }>;
}) {
  const { id } = await params;
  const { pinToken, mode } = await searchParams;

  // All DB / auth / badge / pinned-state work lives in the shared
  // loader so the standalone route and the in-modal embed produce
  // identical StreamRoom props. null → unauthenticated or no such
  // (synthesizable) stream → 404.
  const data = await loadStreamRoomData(id, { pinToken, mode });
  if (!data) notFound();

  return (
    // ── /streams/[id] container ──────────────────────────────────
    // The phone-frame modal chrome (mobile full-bleed / desktop
    // centered 520×min(960px,96vh) frame, dark blurred backdrop,
    // containing-block trick, close-X) lives in `<LiveStreamShell>`
    // — a CLIENT component that owns the `frameRef` and threads it
    // through `<PortalRootProvider>` so MobileLiveLayout's chat
    // drawer + other portaled overlays mount INSIDE the frame on
    // desktop instead of escaping to `document.body`.
    <LiveStreamShell>
      <StreamRoom {...data} />
      {/* SuperChatFab removed — the canonical Super Chat trigger
          inside a live room is the centered Σ button in
          MobileLiveLayout's in-room ActionBar. */}
    </LiveStreamShell>
  );
}
