// What the Connected Apps slide shows, as the server decides it
// (GET /api/me/connected-apps).
//
// NEVER THROWS. Each piece is read on its own and anything that cannot be
// read falls back to that piece of FALLBACK_STATE, so a failure leaves the
// gated apps LOCKED, never unlocked.
//
// A locked account (everyone but admins until Max AI checkout ships) costs no
// key-table query: its storage comes from the encryption key alone ("no_key"
// when it is missing or malformed, else "ready": the table is not probed, and
// the tiles are locked either way) and its keys are NO_KEY. An unlocked
// account gets the real probe and its live keys (provider and hint only).

import "server-only";
import { prisma } from "@/lib/prisma";
import { isXOAuthConfigured } from "@/lib/marketing/x/oauth";
import { isXTokenCryptoConfigured } from "@/lib/marketing/x/tokenCrypto";
import { walletsOf } from "@/lib/max/agent/store";
import { getMaxAiAccess } from "./access";
import { aiKeyCryptoProblem } from "./keyCrypto";
import { keyStorage, keyTableExists, readKeyStatuses } from "./store";
import {
  FALLBACK_STATE,
  NO_KEY,
  type ConnectedAppsState,
  type KeyProvider,
  type KeyStatus,
  type KeyStorage,
} from "./providers";

function noKeys(): Record<KeyProvider, KeyStatus> {
  return { grok: { ...NO_KEY }, claude: { ...NO_KEY } };
}

/** The error's name and code (a Prisma "P2021", say): never its message. */
function errorTag(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" ? `${e.name} (${code})` : e.name;
}

/** Run one read; on any failure log which piece fell back and return the
 *  fallback. */
async function settle<T>(piece: string, read: () => T | Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    console.warn(`[connected-apps] state: ${piece} unreadable, using the fallback:`, errorTag(e));
    return fallback;
  }
}

export async function getConnectedAppsState(
  user: { id: string; isAdmin?: boolean | null; email?: string | null } | null
): Promise<ConnectedAppsState> {
  const [unlocked, xConfigured, xConnected] = await Promise.all([
    settle("access", async () => (await getMaxAiAccess(user)).unlocked === true, FALLBACK_STATE.unlocked),
    settle(
      "x.configured",
      () => isXOAuthConfigured() && isXTokenCryptoConfigured(),
      FALLBACK_STATE.x.configured
    ),
    // The same read the onboarding page makes: the row GET /api/x/me reads.
    settle(
      "x.connected",
      async () => {
        if (!user) return false;
        const row = await prisma.xAccount.findUnique({
          where: { userId: user.id },
          select: { revokedAt: true },
        });
        return !!row && !row.revokedAt;
      },
      FALLBACK_STATE.x.connected
    ),
  ]);
  const x = { configured: xConfigured, connected: xConnected };

  if (!unlocked || !user) {
    const [storage, modelWallet] = await Promise.all([
      settle<KeyStorage>(
        "storage",
        () => (aiKeyCryptoProblem() ? "no_key" : "ready"),
        FALLBACK_STATE.storage
      ),
      settle("model wallets", async () => !!user && (await walletsOf(user.id)).length > 0, false),
    ]);
    return { unlocked: false, ...(modelWallet ? { modelWallet } : {}), x, storage, keys: noKeys() };
  }

  const userId = user.id;
  const storage = await settle<KeyStorage>("storage", () => keyStorage(), FALLBACK_STATE.storage);
  // No table, no rows: skip a query that can only fail. With the encryption
  // key unset ("no_key") rows saved earlier may still be there, so they are
  // read and the key sheet can remove them, but only once the table is
  // known to exist: keyStorage() answers "no_key" before it probes, and right
  // after merge (no SQL, no key yet) every admin view would otherwise log a
  // failed query.
  const tableReady =
    storage === "ready" ||
    (storage === "no_key" && (await settle("table", () => keyTableExists(), false)));
  const keys = tableReady
    ? await settle("keys", () => readKeyStatuses(userId), noKeys())
    : noKeys();
  return { unlocked: true, x, storage, keys };
}
