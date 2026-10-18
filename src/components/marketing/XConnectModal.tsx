"use client";

// XConnectModal — the consent sheet before the OAuth redirect.
//
// Wears TakeoverModalShell (the app's one desktop-modal recipe) so it looks
// like every other takeover. The CTA is an <a>, not a fetch: /api/x/connect
// answers with a 302 to x.com and a browser navigation is the only thing that
// can follow it while keeping the signed state cookie it sets. `next` is the
// page the user is standing on, so the callback lands them back here rather
// than on a default profile URL.
//
// The copy is deliberately about what Sigma READS and promises nothing beyond
// the leaderboards and the diamond points — no future-token language, by rule.
//
// `configured` is /api/x/me's word on whether the deployment holds X app
// credentials. When it says no, the CTA is replaced by a plain sentence:
// /api/x/connect would answer a bare 503 JSON document, and a consent sheet
// that navigates the user into one has promised a flow it cannot run.

import { usePathname, useSearchParams } from "next/navigation";
import { TakeoverModalShell } from "@/components/dock/useDockOrModal";
import { XLogo } from "./XLogo";

export function XConnectModal({
  open,
  onClose,
  configured = true,
}: {
  open: boolean;
  onClose: () => void;
  /** False only when /api/x/me said so; an unknown state stays true so an
   *  old server or a failed read never invents "not available". */
  configured?: boolean;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  if (!open) return null;

  // Same-origin path only — the connect route validates it the way
  // src/app/auth/callback/route.ts does, so a full URL would be dropped
  // there anyway. Strip any stale ?x= result so the callback's fresh one is
  // the only one the button shows.
  const params = new URLSearchParams(search?.toString() ?? "");
  params.delete("x");
  params.delete("x_reason");
  const qs = params.toString();
  const next = `${pathname ?? "/"}${qs ? `?${qs}` : ""}`;
  const href = `/api/x/connect?next=${encodeURIComponent(next)}`;

  return (
    <TakeoverModalShell
      icon={<XLogo size={15} />}
      title="Connect X"
      ariaLabel="Connect X"
      onClose={onClose}
    >
      <div className="px-5 py-5">
        <p className="text-[13.5px] leading-relaxed text-ink-200">
          Sigma reads your public X posts (read-only) and credits engagement on
          posts that use a registered hashtag toward Sigma&apos;s pre-launch
          marketing and farming leaderboards. Your X handle is linked to your
          Sigma wallet. Diamond points are the reward. One connection covers every
          leaderboard you appear on. Sigma never posts for you.
        </p>

        {!configured && (
          <p role="status" className="mt-3 text-[12.5px] leading-relaxed text-ink-400">
            X linking isn&apos;t available on this deployment yet.
          </p>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-ink-700 bg-ink-800 px-4 text-[12.5px] font-bold text-ink-200 transition hover:border-white/20 hover:text-white"
          >
            Not now
          </button>
          {configured && (
            <a
              href={href}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-green-500 px-4 text-[12.5px] font-bold text-black transition hover:bg-green-400"
            >
              <XLogo size={13} />
              Continue to X
            </a>
          )}
        </div>
      </div>
    </TakeoverModalShell>
  );
}
