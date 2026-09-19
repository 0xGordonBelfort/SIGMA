// Server Supabase client — cookie-based session for Route Handlers +
// Server Components.
//
// This module is SERVER-ONLY and uses `next/headers`, which Next.js
// rejects in any client bundle (App Router "use client" components,
// pages/ files, browser-targeted code, etc.). The `import "server-only"`
// directive at the top is a build-time tripwire: if any client bundle
// transitively imports this file, Next.js fails the build immediately
// with a clear stack trace pointing at the offending importer instead
// of producing a confusing "next/headers in pages/ directory" error
// at runtime. If you need a Supabase client from a client component,
// import from `@/lib/supabase/client` instead.
import "server-only";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(
          cookiesToSet: { name: string; value: string; options: CookieOptions }[]
        ) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component — middleware handles refresh
          }
        },
      },
    }
  );
}

// Service-role client for privileged server operations (webhooks, admin)
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL are required for privileged Supabase operations"
    );
  }
  return createSupabaseClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

type AdminClient = ReturnType<typeof createAdminClient>;
let adminClient: AdminClient | null = null;

// Built on FIRST USE, not at import. supabase-js throws "supabaseKey is
// required." straight out of its constructor when the service-role key is
// missing, and the cookie-based createClient above ships from this same
// module — so an eager construction turned an admin-only env gap into a 500
// on every authenticated route and page. Deferring it confines the failure to
// the call sites that actually need service-role access (a deploy with only
// the public keys still authenticates normally).
//
// It stays a client-SHAPED export rather than a getAdminClient() function
// because ~20 modules already call `supabaseAdmin.from(...)` /
// `.channel(...)` / `.auth.admin` directly; the proxy keeps every one of
// those call sites — and the type — exactly as they were.
export const supabaseAdmin: AdminClient = new Proxy({} as AdminClient, {
  get(_target, prop) {
    if (!adminClient) adminClient = createAdminClient();
    const client = adminClient;
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
