"use client";

// Hands a LIVE space's permalink to the app's one live room.
//
// /streams/<id> used to render the old standalone room for any status. It now
// resolves on the server (page.tsx), and for a LIVE row lands here: open the
// v2 room through the controller, once, then replace the URL with /streams so
// the room sits over the Live directory. The room survives the replace
// because LiveRoomProvider lives in the (app) layout, above every page.
//
// The meta is built on the SERVER from the row, not from the viewer's click:
// the room decides host identity from its opener meta alone (the creator it
// hydrates later is display-only), so a creator arriving through a link,
// a notification or the edit page's Go Live would otherwise join their own
// space as audience, with no End, no Requests and no moderation.
//
// ⚠️ The OPTIONAL controller hook, never the plain one. The plain hook's
// no-provider fallback hard-navigates to /streams/<id>, which is this page:
// a reload loop. Without a provider this renders a static card instead.

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useOptionalLiveRoom,
  type LiveRoomMeta,
} from "@/components/liveroom/LiveRoomController";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { SigmaMark } from "@/components/ui/SigmaMark";

export function OpenLiveRoom({
  id,
  meta,
}: {
  id: string;
  meta: LiveRoomMeta;
}) {
  const live = useOptionalLiveRoom();
  const router = useRouter();
  // The context value changes as soon as the room opens (roomId, surface),
  // which re-runs this effect; the ref keeps it to one open and one replace.
  const fired = useRef(false);

  useEffect(() => {
    if (!live || fired.current) return;
    fired.current = true;
    live.openRoom(id, { surface: "modal", meta });
    // On a phone the room is on the front page, and opening it has gone there.
    if (!phoneLayoutNow()) router.replace("/streams");
  }, [live, id, meta, router]);

  if (!live) {
    return (
      <div className="flex min-h-[60vh] w-full items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-2xl border border-ink-700 bg-ink-900 p-6 text-center">
          <div className="text-[15px] font-bold text-white">
            {meta.title ?? "This space is live"}
          </div>
          <p className="mt-1.5 text-sm text-ink-300">
            Live spaces open inside Sigma.
          </p>
          <Link
            href="/streams"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-xl bg-white px-5 text-sm font-bold text-black transition hover:bg-ink-200"
          >
            Go to Live
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[60vh] w-full flex-col items-center justify-center gap-3"
    >
      {/* The mark itself pulses, with no ring around it. */}
      <span aria-hidden className="inline-flex animate-pulse">
        <SigmaMark size={44} title="" />
      </span>
      <span className="text-sm font-semibold text-ink-300">Opening space…</span>
    </div>
  );
}
