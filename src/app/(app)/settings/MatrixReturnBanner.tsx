"use client";

// Reads the Stripe checkout return flag (?matrix=success|cancel|
// unconfigured|already) that /api/subscriptions/stripe/checkout and
// /api/subscriptions/matrix/checkout send the user back with. Nothing read
// it before, so a paid user landed on a membership card that still said
// "no membership" (the webhook usually lands a few seconds later) with no
// word of what happened, and the "unconfigured"/"already" redirects were a
// silent bounce.
//
// success → "Payment received — activating", polling /api/me/subscriptions
// until the GREEN_MATRIX row exists, then router.refresh() so the server
// card re-renders. The flag is stripped from the URL once handled so a
// reload doesn't replay the banner.

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Flag = "success" | "cancel" | "unconfigured" | "already";
const FLAGS: readonly Flag[] = ["success", "cancel", "unconfigured", "already"];

const POLL_MS = 2_500;
const POLL_LIMIT = 24; // ~1 minute

export function MatrixReturnBanner() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("matrix");
  const [flag, setFlag] = useState<Flag | null>(
    raw && (FLAGS as readonly string[]).includes(raw) ? (raw as Flag) : null
  );
  const [activated, setActivated] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);

  // Strip the flag from the URL (keeps other params) once captured.
  useEffect(() => {
    if (!raw) return;
    const next = new URLSearchParams(params.toString());
    next.delete("matrix");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // Run once for the flag present at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (flag !== "success" || activated) return;
    let cancelled = false;
    let tries = 0;
    const tick = async () => {
      if (cancelled) return;
      tries++;
      try {
        const res = await fetch("/api/me/subscriptions", { cache: "no-store" });
        const data = res.ok ? ((await res.json()) as { matrix?: unknown }) : null;
        if (!cancelled && data?.matrix) {
          setActivated(true);
          router.refresh();
          return;
        }
      } catch {
        /* keep polling */
      }
      if (cancelled) return;
      if (tries >= POLL_LIMIT) {
        setGaveUp(true);
        return;
      }
      window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
    };
  }, [flag, activated, router]);

  if (!flag) return null;

  const tone =
    flag === "success"
      ? "border-green-500/30 bg-green-500/10 text-green-200"
      : flag === "unconfigured"
        ? "border-rose-400/30 bg-rose-500/10 text-rose-200"
        : "border-ink-600 bg-ink-900/50 text-ink-300";

  const copy =
    flag === "success"
      ? activated
        ? "Payment received — your Matrix badge is active."
        : gaveUp
          ? "Payment received — activation is taking longer than usual. Refresh in a minute; you won't be charged twice."
          : "Payment received — activating your Matrix badge…"
      : flag === "cancel"
        ? "Checkout cancelled — nothing was charged."
        : flag === "already"
          ? "You already have a live Matrix membership — no second subscription was started."
          : "Card checkout isn't available right now — nothing was charged. Try again later or pay in USDC.";

  return (
    <div
      role="status"
      className={cn(
        "mb-4 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-[12.5px] leading-snug",
        tone
      )}
    >
      <span className="mt-0.5 shrink-0">
        {flag === "success" && !activated && !gaveUp ? (
          <Loader2 size={14} className="animate-spin" />
        ) : flag === "success" ? (
          <Check size={14} strokeWidth={3} />
        ) : null}
      </span>
      <p className="min-w-0 flex-1">{copy}</p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => setFlag(null)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full opacity-70 transition hover:bg-white/5 hover:opacity-100"
      >
        <X size={12} />
      </button>
    </div>
  );
}
