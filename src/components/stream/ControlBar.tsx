"use client";

import { useLocalParticipant, useRoomContext } from "@livekit/components-react";
import { Mic, MicOff, Video as Vid, VideoOff, PhoneOff } from "lucide-react";
import { cn } from "@/lib/utils";

export function ControlBar({
  isHost,
  mode,
}: {
  isHost: boolean;
  mode: "video" | "audio";
}) {
  const { localParticipant } = useLocalParticipant();
  const room = useRoomContext();

  const micOn = localParticipant?.isMicrophoneEnabled ?? false;
  const camOn = localParticipant?.isCameraEnabled ?? false;

  async function toggleMic() {
    if (!localParticipant) return;
    await localParticipant.setMicrophoneEnabled(!micOn);
  }
  async function toggleCam() {
    if (!localParticipant) return;
    await localParticipant.setCameraEnabled(!camOn);
  }
  async function leave() {
    await room.disconnect();
    window.history.back();
  }

  if (!isHost) {
    return (
      <div className="border-t border-ink-600 px-4 py-3 flex items-center justify-center text-sm text-ink-400">
        You are listening as a viewer. <a className="ml-2 underline" href="#">Request to join</a>
      </div>
    );
  }

  return (
    <div className="border-t border-ink-600 px-4 py-3 flex items-center justify-center gap-3">
      <button
        onClick={toggleMic}
        className={cn(
          "h-12 w-12 rounded-full flex items-center justify-center transition",
          micOn
            ? "bg-white text-black hover:bg-ink-200"
            : "bg-ink-700 text-white border border-ink-600 hover:bg-ink-600"
        )}
        aria-label={micOn ? "Mute" : "Unmute"}
      >
        {micOn ? <Mic size={18} /> : <MicOff size={18} />}
      </button>

      {mode === "video" && (
        <button
          onClick={toggleCam}
          className={cn(
            "h-12 w-12 rounded-full flex items-center justify-center transition",
            camOn
              ? "bg-white text-black hover:bg-ink-200"
              : "bg-ink-700 text-white border border-ink-600 hover:bg-ink-600"
          )}
          aria-label={camOn ? "Camera off" : "Camera on"}
        >
          {camOn ? <Vid size={18} /> : <VideoOff size={18} />}
        </button>
      )}

      <button
        onClick={leave}
        className="h-12 px-5 rounded-full bg-red-600 text-white hover:bg-red-500 inline-flex items-center gap-2 transition font-semibold"
      >
        <PhoneOff size={16} /> Leave
      </button>
    </div>
  );
}
