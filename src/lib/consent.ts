// Server-only: writes the consent record into the Supabase account's
// app_metadata with the service-role client. app_metadata is merged key by key
// by Supabase Auth, so the provider keys it already holds are kept.
//
// The sheet's optional third row (Robinhood equities) is a second key,
// written in the same call when it was ticked, and by nothing else
// (src/lib/equities/robinhoodLink.ts). Left unticked, that key is not
// touched: an authorization given earlier stays. The same while the link is
// switched off (src/lib/equities/linkSwitch.ts), whatever the caller says.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  CONSENT_META_KEY,
  CONSENT_VERSION,
  type ConsentRecord,
} from "@/lib/consent-shared";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { EQUITIES_META_KEY, equitiesAuthorization } from "@/lib/equities/robinhoodLink";

export async function recordConsent(
  authUserId: string,
  via: ConsentRecord["via"],
  options: { equities?: boolean } = {}
): Promise<void> {
  const at = new Date().toISOString();
  const record: ConsentRecord = { v: CONSENT_VERSION, at, via };
  const { error } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
    app_metadata: {
      [CONSENT_META_KEY]: record,
      ...(options.equities === true && equitiesLinkOn()
        ? { [EQUITIES_META_KEY]: equitiesAuthorization(via, at) }
        : {}),
    },
  });
  if (error) throw new Error(`recordConsent failed: ${error.message}`);
}
