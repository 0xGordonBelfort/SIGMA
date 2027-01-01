"use client";

// The addresses a profile shows beside Sigma's own, for show: a box for each, and one slide once any
// of them has changed.

import { useState, type ReactNode } from "react";
import { OTHER_WALLETS, useOtherWallets, type OtherWallet } from "@/app/(app)/settings/wallet/useOtherWallets";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { Foot, type Said } from "@/components/rewards/phone/DrawerParts";
import { practiceOn } from "@/components/token/phone/practice";
import { TokenArt } from "@/components/ui/TokenArt";
import { perpLogoUrl } from "@/features/perps/marketNames";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { cn } from "@/lib/utils";
import { CopyIcon } from "./CopyIcon";
import { pretend } from "./pretend";
import { Group } from "./SettingsFrame";
import s from "./settings.module.css";

const Coin = ({ of }: { of: string }) => <TokenArt ticker={of} logoUrl={perpLogoUrl(of)} size={36} className="!rounded-[9px]" />;
const Network = ({ of }: { of: "ethereum" | "solana" }) => <ChainPlate chain={of} size={36} className="!rounded-[9px]" />;
const ART: Record<OtherWallet, ReactNode> = { bitcoinAddress: <Coin of="BTC" />, ethereumAddress: <Network of="ethereum" />, dogecoinAddress: <Coin of="DOGE" /> };

export function OtherWallets({ initial, solana }: { initial: Record<OtherWallet, string | null>; /** One from before Sigma made its own: it is read only. */ solana: string | null }) {
  const [drawn] = useState(practiceOn);
  const { draft, type, changed, busy, error, setError, told, done, save } = useOtherWallets(initial, drawn ? pretend() : fetch);
  const said: Said | null = error ? { kind: "err", text: told ? error.replace(/\.$/, "") : "Couldn't save it. Try again" } : done ? { kind: "ok", text: "Saved" } : null;
  return (
    <>
      <Group name="Other wallets">
        {OTHER_WALLETS.map(({ key, label, placeholder }) => (
          <label key={key} className={cn(s.row, s.entry)}>
            {ART[key]}
            <span className={s.entryName}>{label}</span>
            <input
              type="text"
              aria-label={`${label} address`}
              placeholder={placeholder}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              readOnly={busy}
              value={draft[key]}
              onChange={(e) => {
                setError(null);
                type(key, e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </label>
        ))}
        {solana ? (
          <div className={cn(s.row, s.entry)}>
            <Network of="solana" />
            <span className={s.entryName}>Solana</span>
            <span className={s.entryWords}>{shortWallet(solana)}</span>
            <CopyIcon text={solana} name="the Solana address" />
          </div>
        ) : null}
      </Group>
      {changed.length > 0 || said ? (
        <div className={s.saving}>
          <Foot said={said} slide={changed.length > 0 ? { id: "wallets", label: busy ? "Saving…" : "Slide to save", ready: !busy, busy, go: () => void save() } : null} />
        </div>
      ) : null}
    </>
  );
}
