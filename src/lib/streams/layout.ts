// What those on a live room's stage have put up in it: its linked chart, its pinned posts, and the
// desktop's tickers, collections and answers of Max (Stream.pinnedState).
//
// ⚠️ ONE COLUMN FOR ALL OF IT, and two routes that write to it (pinned-state and pins). So a
// change is made with the room's row held: it finds what the one before it left there, and leaves
// everything it does not change as it is.

import "server-only";
import type { Prisma } from "@prisma/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/** What is up in the room, held until the transaction this is part of is done. */
export async function holdLayout(tx: Prisma.TransactionClient, id: string): Promise<Record<string, unknown>> {
  const [row] = await tx.$queryRaw<{ pinnedState: unknown }[]>`SELECT "pinnedState" FROM "Stream" WHERE "id" = ${id} FOR UPDATE`;
  const now = row?.pinnedState;
  return now && typeof now === "object" && !Array.isArray(now) ? (now as Record<string, unknown>) : {};
}

/** Whoever is in the room reads it again. A signal and no more than that: anybody with the app's
 *  public key can send one. */
export async function sayLayoutChanged(id: string): Promise<void> {
  await supabaseAdmin
    .channel(`stream:${id}:layout`)
    .send({ type: "broadcast", event: "changed", payload: {} })
    .catch(() => {
      // They have it with their next read of the room.
    });
}
