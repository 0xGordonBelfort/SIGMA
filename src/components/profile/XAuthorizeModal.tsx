"use client";

// XAuthorizeModal — the consent sheet behind the profile row's X button
// (founder 2026-10-06): the place a user links their X account and
// authorizes Sigma to read it.
//
// ⚠️ THE CONNECTION IS NOT WIRED. There is no X OAuth client, no callback
// route, and no stored grant anywhere in this repo — the founder asked for
// the button and the sheet ahead of that work. So this sheet states exactly
// what the authorization WILL cover and leaves the authorize control
// disabled, with the reason on the control itself. It never opens a popup it
// cannot complete, and it never reports a connection it did not make.
//
// When the grant lands: give the button an href/handler to the OAuth start
// route, drop `PENDING_NOTE`, and read the linked handle back from the
// account so the sheet can show "Connected as @handle · Disconnect".

import { XLogo } from "@/components/icons/XLogo";
import { Button } from "@/components/ui/Button";

/** The one line that keeps this sheet honest. Delete it with the stub. */
const PENDING_NOTE = "X linking isn't switched on yet — this is the consent screen it will use.";

const SCOPES = [
  "Your public posts and replies, to match your trading calls to what you said about them.",
  "Your handle and display name, so your Sigma profile can show a verified X link.",
  "Your follower and following counts, for the leaderboard's social signal.",
];

export function XAuthorizeModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Link your X account"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
      />
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-ink-800 text-white ring-1 ring-inset ring-white/10">
            <XLogo size={17} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-extrabold text-white">
              Link your X account
            </h2>
            <p className="text-[12px] text-ink-400">
              Authorize Sigma to read your X activity.
            </p>
          </div>
        </div>

        <div className="px-5 py-4">
          <p className="text-[12.5px] font-semibold text-ink-300">
            What Sigma would read
          </p>
          <ul className="mt-2 space-y-2">
            {SCOPES.map((s) => (
              <li
                key={s}
                className="flex gap-2 text-[12.5px] leading-snug text-ink-300"
              >
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-green-400" />
                {s}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] leading-snug text-ink-500">
            Read-only. Sigma never posts as you, and you can disconnect at any
            time from settings.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-4">
          <Button variant="secondary" size="sm" className="rounded-lg" onClick={onClose}>
            Not now
          </Button>
          <Button
            size="sm"
            className="rounded-lg"
            disabled
            title={PENDING_NOTE}
          >
            Authorize on X
          </Button>
        </div>
        <p className="px-5 pb-4 text-right text-[11px] text-amber-300/90">
          {PENDING_NOTE}
        </p>
      </div>
    </div>
  );
}
