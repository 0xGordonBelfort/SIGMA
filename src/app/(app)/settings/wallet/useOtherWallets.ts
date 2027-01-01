"use client";

// Settings → Wallet → Other wallets, without its looks: the three addresses a profile can show. The
// desktop's form (OtherWalletsEditor.tsx, whose header says why a Solana one is not among them) and
// the phone's page (components/settings/phone/OtherWallets.tsx) draw the same one.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { isValidBitcoin, isValidDogecoin, isValidEthereum } from "@/lib/wallets";

export type OtherWallet = "bitcoinAddress" | "ethereumAddress" | "dogecoinAddress";

export const OTHER_WALLETS: { key: OtherWallet; label: string; placeholder: string; valid: (v: string) => boolean }[] = [
  { key: "bitcoinAddress", label: "Bitcoin", placeholder: "bc1…", valid: isValidBitcoin },
  { key: "ethereumAddress", label: "Ethereum", placeholder: "0x…", valid: isValidEthereum },
  { key: "dogecoinAddress", label: "Dogecoin", placeholder: "D…", valid: isValidDogecoin },
];

/** `ask` is what a save is sent with: a practice run on the phone hands in one that sends nothing. */
export function useOtherWallets(initial: Record<OtherWallet, string | null>, ask: typeof fetch = fetch) {
  const router = useRouter();
  const [saved, setSaved] = useState<Record<OtherWallet, string>>({
    bitcoinAddress: initial.bitcoinAddress ?? "",
    ethereumAddress: initial.ethereumAddress ?? "",
    dogecoinAddress: initial.dogecoinAddress ?? "",
  });
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** `error` is a sentence for the reader, and not what a failed request calls itself. */
  const [told, setTold] = useState(false);
  const [done, setDone] = useState(false);

  const changed = OTHER_WALLETS.filter((f) => draft[f.key].trim() !== saved[f.key]);
  const invalid = OTHER_WALLETS.find((f) => {
    const v = draft[f.key].trim();
    return v !== "" && !f.valid(v);
  });

  const type = (key: OtherWallet, value: string) => {
    setDone(false);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  async function save() {
    if (busy || changed.length === 0) return;
    if (invalid) {
      setError(`That ${invalid.label} address doesn't look right.`);
      setTold(true);
      return;
    }
    setBusy(true);
    setError(null);
    setTold(false);
    setDone(false);
    const body: Partial<Record<OtherWallet, string>> = {};
    for (const f of changed) body[f.key] = draft[f.key].trim();
    try {
      const res = await ask("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const said =
          typeof data.detail === "string"
            ? data.detail
            : typeof data.error === "string" && /\s/.test(data.error)
              ? data.error
              : null;
        setTold(said !== null);
        throw new Error(said ?? `Couldn't save (${res.status}).`);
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

  return { draft, type, changed, busy, error, setError, told, done, save };
}
