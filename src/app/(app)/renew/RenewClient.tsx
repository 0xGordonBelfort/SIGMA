"use client";

// Client half of /renew — hosts the REAL BadgesModal, open, as the
// Matrix pay/renew surface. Closing it returns the (signed-in) user to
// the feed — the page has no content of its own, the modal IS the page.
// NOT "/": that's the logged-out marketing landing and the middleware
// doesn't bounce authed users off it, so closing used to dump a paying
// subscriber on a "JOIN TODAY / Create account" splash outside the shell.
import { useRouter } from "next/navigation";
import { BadgesModal } from "@/components/org/BadgesModal";

export function RenewClient() {
  const router = useRouter();
  return (
    <div className="min-h-[60vh]">
      <BadgesModal open onClose={() => router.push("/feed")} />
    </div>
  );
}
