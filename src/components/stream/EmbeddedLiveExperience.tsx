"use client";

// EmbeddedLiveExperience — renders the REAL live room (the exact
// same StreamRoom → AudioSpaceLayout → MobileLiveLayout stack the
// /streams/[id] route uses) inside whatever container mounts it,
// e.g. the LaunchDetailModal's Voice Chat / Live Studio view.
//
// It fetches the full server-built prop set through the
// `getEmbeddedStreamRoomData` server action (which calls the same
// `loadStreamRoomData` loader the page uses), then mounts
// <StreamRoom {...props}/>. StreamRoom owns the LiveKit token fetch
// + connection from there, so the experience is identical to the
// standalone route — same title menu, host info, three-dot menu,
// chat drawer, pinned strip, everything.
//
// The host frame + PortalRootProvider that LiveStreamShell normally
// supplies are provided by the caller (the modal already wraps this
// in a contained frame + PortalRootProvider), so this component
// only needs to render StreamRoom itself.

import { useEffect, useState } from "react";
import { StreamRoom, type StreamRoomProps } from "./StreamRoom";
import { MaxAwakeningPrewarm } from "@/components/max/MaxAwakeningPrewarm";
import { getEmbeddedStreamRoomData } from "./embeddedLiveActions";

export function EmbeddedLiveExperience({
  streamId,
  pinToken,
  mode,
  suppressInRoomActionBar,
}: {
  /** Stream id to mount — a launch's `activeStreamId` or a derived
   *  `sigma-live-<mint>` id. The loader upserts a Stream row for
   *  these so StreamRoom's LiveKit token fetch resolves. */
  streamId: string;
  /** Launch mint to seed as the room's overlay/pinned ticker. */
  pinToken?: string;
  /** Initial view: "video" → Live Studio (STAGE), "audio" → Voice
   *  Chat (AUDIO). */
  mode?: "audio" | "video";
  /** Forwarded to StreamRoom — when true, the in-room ActionBar is
   *  fully suppressed in the underlying MobileLiveLayout. Used by
   *  the LaunchDetailModal so its own permanent 5-button ActionBar
   *  doesn't double up with the room's bottom chrome. */
  suppressInRoomActionBar?: boolean;
}) {
  const [data, setData] = useState<StreamRoomProps | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    getEmbeddedStreamRoomData(streamId, pinToken, mode)
      .then((d) => {
        if (cancelled) return;
        if (d) {
          setData(d);
          setStatus("ready");
        } else {
          setErrorMsg("This live space isn't available.");
          setStatus("error");
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setErrorMsg(e instanceof Error ? e.message : String(e));
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [streamId, pinToken, mode]);

  if (status === "error") {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center text-sm text-ink-400">
        {errorMsg ?? "Couldn't load the live space."}
      </div>
    );
  }
  if (status === "loading" || !data) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-sm text-ink-400">
        Connecting…
      </div>
    );
  }
  return (
    <>
      <StreamRoom
        {...data}
        suppressInRoomActionBar={suppressInRoomActionBar}
      />
      {/* Hidden awakening-orb prewarm — same one LiveStreamShell runs
          on the standalone route so the MaxCoPilotDrawer opens without
          the first-paint stutter. */}
      <MaxAwakeningPrewarm />
    </>
  );
}
