"use client";

// What its host links to a real room, on everybody's Chart tab. The room keeps it with the rest
// of what is up in it (lib/streams/chart, PUT /api/streams/[id]/pinned-state), so whoever comes in
// later has it too, and a coin has the room under its own Live Spaces. The host's pick is on
// their own screen with the tap.

import { useMemo, useRef, useState } from "react";
import { tokenId } from "@/components/token/phone/linkable";
import type { Linked } from "../roomDesk";
import { ask } from "./ask";
import { keptOf, linkedOf, type ServerRoom } from "./room";

const chartId = ({ token, page }: Linked) => (token ? tokenId(token) : "coin" in page ? page.coin : "");

export function useLinked({ id, room, read, stale }: { id: string; room: ServerRoom | null; read: () => Promise<void>; stale: () => void }): { linked: Linked | null; link: (to: Linked | null) => void } {
  const [thought, setThought] = useState<{ to: Linked | null } | null>(null);
  const chart = room?.chart ?? null;
  const shown = useRef<Linked | null>(null);
  const linked = useMemo(() => {
    const next = thought ? thought.to : chart && linkedOf(chart);
    // The same chart is the same link: its page is not drawn again with every read of the room.
    return next && shown.current && chartId(next) === chartId(shown.current) ? shown.current : next;
  }, [thought, chart]);
  shown.current = linked;

  const link = (to: Linked | null) => {
    const mine = { to };
    setThought(mine);
    stale();
    void ask("PUT", `/api/streams/${id}/pinned-state`, { tradeToken: to && { ...keptOf(to), athUsd: null } }, to ? "The chart isn't linked. Try again" : "The chart is still linked. Try again")
      .then(stale)
      .then(read)
      .then(() => setThought((now) => (now === mine ? null : now)));
  };
  return { linked, link };
}
