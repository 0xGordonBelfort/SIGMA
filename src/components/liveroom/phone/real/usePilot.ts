"use client";

// MAXX AI in a real room: on stage or not, and what its host has told it, are the server's.
// Whether it reads the Super Chats out is this device's own, under the name the desktop's room
// keeps it by.

import { useState } from "react";
import { toast } from "@/lib/ui/toast";
import type { Pilot } from "../roomDesk";
import { ask } from "./ask";
import type { ServerRoom } from "./room";

const ALOUD = "sigma:readSuperChatsAloud";
const readAloud = () => {
  try {
    return window.localStorage.getItem(ALOUD) === "1";
  } catch {
    return false;
  }
};

export function usePilot({ id, room, read, stale }: { id: string; room: ServerRoom | null; read: () => Promise<void>; stale: () => void }): { pilot: Pilot; setPilot: (to: Partial<Pilot>) => void } {
  const [aloud, setAloud] = useState(readAloud);
  const [thought, setThought] = useState<Partial<ServerRoom["pilot"]> | null>(null);
  const pilot: Pilot = { on: room?.pilot.on ?? false, knows: room?.pilot.knows ?? "", ...thought, aloud };

  const setPilot = (to: Partial<Pilot>) => {
    if (to.aloud !== undefined) {
      setAloud(to.aloud);
      try {
        window.localStorage.setItem(ALOUD, to.aloud ? "1" : "0");
      } catch {
        // It is asked for again next time.
      }
    }
    if (to.on === undefined && to.knows === undefined) return;
    const { on = pilot.on, knows } = to;
    setThought({ on, ...(knows === undefined ? {} : { knows }) });
    stale();
    void ask("PUT", `/api/streams/${id}/copilot`, { coPilotEnabled: on, ...(knows === undefined ? {} : { coPilotContext: knows || null }) }, knows === undefined ? "MAXX AI didn't get that. Try again" : "That isn't saved. Try again")
      .then((said) => {
        if (said && knows !== undefined) toast("Saved");
        stale();
      })
      .then(read)
      .then(() => setThought(null));
  };
  return { pilot, setPilot };
}
