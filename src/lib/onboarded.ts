// Server-only: marks the Supabase account as onboarded (app_metadata, merged
// key by key, so the provider keys are kept). See onboarding-state.ts.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ONBOARDED_META_KEY } from "@/app/onboarding/onboarding-state";

export async function markOnboarded(authUserId: string): Promise<void> {
  const { error } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
    app_metadata: { [ONBOARDED_META_KEY]: new Date().toISOString() },
  });
  if (error) throw new Error(`markOnboarded failed: ${error.message}`);
}
