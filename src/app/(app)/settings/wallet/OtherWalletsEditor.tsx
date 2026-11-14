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

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { isValidBitcoin, isValidDogecoin, isValidEthereum } from "@/lib/wallets";

type Field = "bitcoinAddress" | "ethereumAddress" | "dogecoinAddress";

const FIELDS: { key: Field; label: string; placeholder: string; valid: (v: string) => boolean }[] = [
  { key: "bitcoinAddress", label: "Bitcoin", placeholder: "bc1…", valid: isValidBitcoin },
  { key: "ethereumAddress", label: "Ethereum", placeholder: "0x…", valid: isValidEthereum },
  { key: "dogecoinAddress", label: "Dogecoin", placeholder: "D…", valid: isValidDogecoin },
];

export function OtherWalletsEditor({
  initial,
}: {
  initial: Record<Field, string | null>;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState<Record<Field, string>>({
    bitcoinAddress: initial.bitcoinAddress ?? "",
    ethereumAddress: initial.ethereumAddress ?? "",
    dogecoinAddress: initial.dogecoinAddress ?? "",
  });
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const changed = FIELDS.filter((f) => draft[f.key].trim() !== saved[f.key]);
  const invalid = FIELDS.find((f) => {
    const v = draft[f.key].trim();
    return v !== "" && !f.valid(v);
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || changed.length === 0) return;
    if (invalid) {
      setError(`That ${invalid.label} address doesn't look right.`);
      return;
    }
    setBusy(true);
    setError(null);
    setDone(false);
    const body: Partial<Record<Field, string>> = {};
    for (const f of changed) body[f.key] = draft[f.key].trim();
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof data.detail === "string"
            ? data.detail
            : typeof data.error === "string" && /\s/.test(data.error)
              ? data.error
              : `Couldn't save (${res.status}).`;
        throw new Error(msg);
      }
      const next = { ...saved };
      for (const f of changed) next[f.key] = draft[f.key].trim();
      setSaved(next);
      setDraft(next);
      setDone(true);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-ink-700/80 bg-ink-900/40 px-4 py-4">
      {FIELDS.map((f) => (
        <label key={f.key} className="block">
          <span className="text-xs uppercase font-bold tracking-wider text-ink-400">
            {f.label}
          </span>
          <input
            type="text"
            value={draft[f.key]}
            onChange={(e) => {
              setDone(false);
              setDraft((d) => ({ ...d, [f.key]: e.target.value }));
            }}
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
