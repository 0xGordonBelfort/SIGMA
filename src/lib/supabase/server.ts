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
export const supabaseAdmin = createSupabaseClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);
