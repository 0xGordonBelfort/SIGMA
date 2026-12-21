// Server-only: writes the consent record into the Supabase account's
// app_metadata with the service-role client. app_metadata is merged key by key
// by Supabase Auth, so the provider keys it already holds are kept.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  CONSENT_META_KEY,
  CONSENT_VERSION,
  type ConsentRecord,
} from "@/lib/consent-shared";

export async function recordConsent(
  authUserId: string,
  via: ConsentRecord["via"]
): Promise<void> {
  const record: ConsentRecord = {
    v: CONSENT_VERSION,
    at: new Date().toISOString(),
    via,
  };
  const { error } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
    app_metadata: { [CONSENT_META_KEY]: record },
  });
  if (error) throw new Error(`recordConsent failed: ${error.message}`);
}
