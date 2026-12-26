"use client";

// The paper-hands acknowledgement — the surface the sell path requires and
// that disclosure.ts has named since the pivot (P7 / P8). Mounted ONCE in the
// app shell; it registers itself as the prompter the sell path asks through
// requestPaperHandsAck, shows the founder's sentence verbatim, and records the
// holder's acknowledgement (per wallet + mint, this browser) so it is never
// asked again here. Declining closes the sheet and the sell is refused by
// name, exactly as before — nothing is ever signed past an unanswered prompt.
//
// Wears TakeoverModalShell, the app's one desktop-modal recipe, so it looks
// like every other takeover.
import { useCallback, useEffect, useRef, useState } from "react";
import { Receipt } from "lucide-react";
import { TakeoverModalShell } from "@/components/dock/useDockOrModal";
import { PAPER_HANDS_TAX_DISCLOSURE } from "@/lib/marketing/client/disclosure";
import { registerPaperHandsAckPrompter, type PaperHandsAckRequest } from "@/lib/marketing/client/paperHandsAckGate";

type Pending = PaperHandsAckRequest & { resolve: (ok: boolean) => void };

function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id;
}

export function PaperHandsDisclosureAckHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  useEffect(() => {
    return registerPaperHandsAckPrompter(
      (req) =>
        new Promise<boolean>((resolve) => {
          const p: Pending = { ...req, resolve };
          pendingRef.current = p;
          setPending(p);
        })
    );
  }, []);

  const settle = useCallback((ok: boolean) => {
    const p = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    p?.resolve(ok);
  }, []);

  // An unmount mid-prompt must not leave the sell path hanging.
  useEffect(() => () => pendingRef.current?.resolve(false), []);

  if (!pending) return null;
  return (
    <TakeoverModalShell
      icon={<Receipt size={15} />}
      title="Before your first sell"
      subtitle={`Your airdrop allocation of ${shortId(pending.mint)}`}
      ariaLabel="Paper-hands tax acknowledgement"
      onClose={() => settle(false)}
      // Over the phone's sell screen (150), which waits for this answer.
      layer="z-[190]"
    >
      <div className="space-y-3 text-[13px] leading-relaxed text-ink-300">
        {/* P7, verbatim — the same sentence the create form printed. */}
        <p className="font-bold text-white">{PAPER_HANDS_TAX_DISCLOSURE}</p>
        <p>
          The tax follows the launch&apos;s fee split: the team wallet and the dev share are paid,
          and the holders&apos; share is burned. It counts everything that leaves this wallet, coins
          you bought too, for 7 days from your first claim.
        </p>
        <p className="text-ink-500">
          You&apos;ll see this once per token on this device. Confirming records that you&apos;ve read it;
          declining leaves the sell unsent.
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => settle(false)}
            className="rounded-lg border border-ink-700 px-3 py-1.5 text-[12px] font-bold text-ink-300 transition-colors hover:text-white"
          >
            Not now
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => settle(true)}
            className="rounded-lg bg-white px-3.5 py-1.5 text-[12px] font-extrabold text-black transition-colors hover:bg-ink-100"
          >
            I understand
          </button>
        </div>
      </div>
    </TakeoverModalShell>
  );
}
