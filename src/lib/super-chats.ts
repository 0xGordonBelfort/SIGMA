// SERVER-ONLY Super Chat helpers + re-exports of the shared module.
//
// This file is the route-handler / Stripe-webhook entry point. It
// keeps the original public surface (route.ts and webhook/route.ts
// import from `@/lib/super-chats`), but the constants + math have
// moved into `super-chats-shared.ts` so client code can import them
// without dragging in `next/headers` via the Supabase admin client.
//
// If you're adding a new helper:
//   - touches no I/O / no `next/headers` / no Supabase admin?
//       → put it in `super-chats-shared.ts`
//   - server-only (broadcast, DB write helpers, signed-url generation)?
//       → keep it here
//
// See `super-chats-shared.ts` for the rationale + the markup math.
//
// The `import "server-only"` directive at the top is a build-time
// tripwire: if any "use client" component (or anything ending up in
// the browser bundle) ever transitively imports this file, the build
// fails immediately with a stack pointing at the offending importer.
// That's specifically how we keep this safe long-term — not just
// today, but for every future change.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";

// Re-export every pure helper from the shared module so existing
// callers (route handlers, webhooks, server-side utilities) don't
// need to update their imports.
export {
  SUPER_CHAT_MIN_USD,
  SUPER_CHAT_MAX_USD,
  SUPER_CHAT_CREATOR_PCT,
  SUPER_CHAT_PLATFORM_PCT,
  splitSuperChatCents,
  MOBILE_SUPER_CHAT_MARKUP_PCT,
  MOBILE_SUPER_CHAT_PLATFORM_PCT_OF_BASE,
  MOBILE_SUPER_CHAT_AFTER_STORE_PCT,
  applyMobileMarkup,
  splitMobileSuperChatCents,
  MOBILE_SUPER_CHAT_DISCLAIMER,
} from "@/lib/super-chats-shared";

/**
 * Broadcast a paid SuperChat to both the per-stream chat channel (so the
 * sidebar pins it) and the dedicated super-chat channel (so the top-of-screen
 * banner can fire even if the user isn't viewing the chat panel).
 *
 * SERVER-ONLY: uses the Supabase admin client. Don't import from a
 * "use client" component or anywhere on the Pages Router.
 */
export async function broadcastSuperChat(streamId: string, payload: unknown) {
  await Promise.all([
    supabaseAdmin
      .channel(`chat:${streamId}`)
      .send({ type: "broadcast", event: "super_chat", payload })
      .catch(() => {}),
    supabaseAdmin
      .channel(`super_chats:${streamId}`)
      .send({ type: "broadcast", event: "new", payload })
      .catch(() => {}),
  ]);
}
