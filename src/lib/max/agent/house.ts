// Max himself, before a model is connected: the voice the app has had all along, on the
// app's own account. He knows the markets and the platform, and holds nothing.

import "server-only";
import { askMax } from "../llm";
import { getActiveLore, type MaxLoreEntry } from "../lore";
import { routeReply } from "../router";
import { spoken } from "./brain";
import type { Said } from "./types";
import { SAY } from "./words";

export async function house(text: string, said: readonly Said[], demo: boolean): Promise<string> {
  const lore = await getActiveLore().catch((): MaxLoreEntry[] => []);
  try {
    const { reply } = await askMax({ message: text, history: said.map((s) => ({ role: s.who === "max" ? "max" : "user", body: s.text })), lore });
    return spoken(reply) || SAY.noAnswer;
  } catch (e) {
    console.warn("[max] the house voice:", e instanceof Error ? `${e.name}: ${e.message}` : e);
  }
  try {
    return spoken(await routeReply(text, { lore, demo })) || SAY.noAnswer;
  } catch (e) {
    console.error("[max] and its stand-in:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return SAY.noAnswer;
  }
}
