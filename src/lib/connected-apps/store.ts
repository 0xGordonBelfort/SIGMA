// The stored Grok and Claude keys: AiProviderKey (prisma/schema.prisma;
// SQL prisma/sql/2026-12-21-ai-provider-keys.sql, NOT YET APPLIED).
//
// One row per (account, provider). A save replaces the key in place; a
// removal is a soft revoke (revokedAt stamped, encryptedKey blanked), like
// XAccount: the row is never deleted. Reads for the browser select provider
// and keyHint only: the envelope never leaves this file except into the
// database. It is opened in one place, openProviderKey below, for a call to
// the provider on its owner's own behalf (max/agent/brain.ts).
//
// Until the SQL is applied, keyStorage() answers "not_migrated" and the
// routes refuse writes with 503 NOT_MIGRATED instead of failing on a missing
// table. The probe is pgTableExistsStrict, uncached and uncaught on purpose:
// a database that cannot be reached is an error, never "not migrated".

import "server-only";
import { prisma } from "@/lib/prisma";
import { pgTableExistsStrict } from "@/lib/pgProbe";
import { aiKeyCryptoProblem, decryptAiKey, encryptAiKey, keyHint } from "./keyCrypto";
import { NO_KEY, isKeyProvider, type KeyProvider, type KeyStatus, type KeyStorage } from "./providers";

const KEY_TABLE = "AiProviderKey";

/** Whether the AiProviderKey table exists. Throws when the database cannot be
 *  asked. (The removal route uses it on its own: a key can be removed
 *  whenever the table exists, even with the encryption key unset.) */
export function keyTableExists(): Promise<boolean> {
  return pgTableExistsStrict(KEY_TABLE);
}

/** Whether keys can be saved here: the encryption key first ("no_key" needs
 *  no database), then the table. A database error is thrown, not answered. */
export async function keyStorage(): Promise<KeyStorage> {
  if (aiKeyCryptoProblem()) return "no_key";
  return (await keyTableExists()) ? "ready" : "not_migrated";
}

/** The account's live keys as the browser may see them: both providers,
 *  always; NO_KEY where there is none. Never reads encryptedKey. */
export async function readKeyStatuses(userId: string): Promise<Record<KeyProvider, KeyStatus>> {
  const rows = await prisma.aiProviderKey.findMany({
    where: { userId, revokedAt: null },
    select: { provider: true, keyHint: true },
  });
  const out: Record<KeyProvider, KeyStatus> = { grok: { ...NO_KEY }, claude: { ...NO_KEY } };
  for (const row of rows) {
    if (isKeyProvider(row.provider)) out[row.provider] = { connected: true, hint: row.keyHint || null };
  }
  return out;
}

/** Store a key the provider has just accepted. Encrypts first (throws
 *  AiKeyCryptoMissingError / AiKeyCryptoMalformedError rather than write
 *  plaintext), then upserts on (userId, provider): a revoked row comes back to
 *  life with the new key. */
export async function saveProviderKey(
  userId: string,
  provider: KeyProvider,
  plainKey: string
): Promise<KeyStatus> {
  if (!isKeyProvider(provider)) throw new TypeError("saveProviderKey: not a key provider.");
  const encryptedKey = encryptAiKey(plainKey, { userId, provider });
  const hint = keyHint(plainKey);
  const now = new Date();
  await prisma.aiProviderKey.upsert({
    where: { userId_provider: { userId, provider } },
    create: { userId, provider, encryptedKey, keyHint: hint, validatedAt: now },
    update: { encryptedKey, keyHint: hint, validatedAt: now, revokedAt: null },
  });
  return { connected: true, hint: hint || null };
}

/** The account's own live key, for one call to its provider. It goes nowhere
 *  else: not into an answer, a log or a cache. Null where there is none, or
 *  where it can't be opened any more (the encryption key was changed). */
export async function openProviderKey(userId: string, provider: KeyProvider): Promise<string | null> {
  if (!(await keyTableExists())) return null;
  const row = await prisma.aiProviderKey.findUnique({
    where: { userId_provider: { userId, provider } },
    select: { encryptedKey: true, revokedAt: true },
  });
  return !row || row.revokedAt ? null : decryptAiKey(row.encryptedKey, { userId, provider });
}

/** Soft revoke: the live row (if any) is stamped and its envelope blanked.
 *  Idempotent; the row stays. */
export async function revokeProviderKey(userId: string, provider: KeyProvider): Promise<void> {
  if (!isKeyProvider(provider)) throw new TypeError("revokeProviderKey: not a key provider.");
  await prisma.aiProviderKey.updateMany({
    where: { userId, provider, revokedAt: null },
    data: { revokedAt: new Date(), encryptedKey: "" },
  });
}
