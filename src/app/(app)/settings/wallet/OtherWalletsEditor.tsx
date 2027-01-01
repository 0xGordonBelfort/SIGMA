"use client";

// Settings → Wallet → Other wallets editor.
//
// The page used to send users to /settings to add a Bitcoin / Ethereum /
// Dogecoin address, and nothing there (or anywhere) could write them — a dead
// end. PATCH /api/me already accepts and validates all three (format-checked,
// display-only, "" clears), so this is the missing form.
//
// The external SOLANA address is deliberately not editable here: PATCH /api/me
// refuses any Solana address that isn't attested by the wallet linker
// (WALLET_NOT_ATTESTED), because that column anchors token gates and diamond
// accrual. It is set by connecting the wallet above.

import { Check, Loader2 } from "lucide-react";
import { OTHER_WALLETS, useOtherWallets, type OtherWallet } from "./useOtherWallets";

export function OtherWalletsEditor({
  initial,
}: {
  initial: Record<OtherWallet, string | null>;
}) {
  const { draft, type, changed, busy, error, done, save } = useOtherWallets(initial);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-3 rounded-xl border border-ink-700/80 bg-ink-900/40 px-4 py-4"
    >
      {OTHER_WALLETS.map((f) => (
        <label key={f.key} className="block">
          <span className="text-xs uppercase font-bold tracking-wider text-ink-400">
            {f.label}
          </span>
          <input
            type="text"
            value={draft[f.key]}
            onChange={(e) => type(f.key, e.target.value)}
            placeholder={f.placeholder}
            spellCheck={false}
            autoComplete="off"
            className="mt-1 w-full h-10 rounded-xl border border-ink-600 bg-ink-900/40 px-3 text-sm font-mono outline-none focus:border-white placeholder:text-ink-500"
          />
        </label>
      ))}
      <p className="text-[11px] text-ink-500">
        Leave a field empty to remove that address. An external Solana wallet
        is added by connecting it on the Sigma Wallet card above.
      </p>
      {error && <div className="text-xs text-red-400">{error}</div>}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={busy || changed.length === 0}
          className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-white text-black text-sm font-bold hover:bg-ink-200 transition disabled:opacity-50"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : null}
          Save wallets
        </button>
        {done && (
          <span className="text-xs text-green-400 inline-flex items-center gap-1">
            <Check size={12} /> Saved
          </span>
        )}
      </div>
    </form>
  );
}
