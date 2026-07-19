"use client";

// Client half of /renew — hosts the REAL BadgesModal, open, as the
// Matrix pay/renew surface. Closing it returns home (the page has no
// content of its own — the modal IS the page).
import { useRouter } from "next/navigation";
import { BadgesModal } from "@/components/org/BadgesModal";

export function RenewClient() {
  const router = useRouter();
  return (
    <div className="min-h-[60vh]">
      <BadgesModal open onClose={() => router.push("/")} />
    </div>
  );
}
