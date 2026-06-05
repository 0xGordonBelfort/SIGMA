import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Support — in-app help page for the new "Support" left-nav item.
// Placeholder for now: links/contact channels and a help-article
// index will be wired up later. Intentionally an internal route (not
// an external URL) so it lives inside the app shell.
export default async function SupportPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">Support</h1>
      <div className="px-6 py-16 text-center text-ink-400">
        Need a hand? Our help center is coming soon. In the meantime,
        reach out and we'll get back to you.
      </div>
    </div>
  );
}
