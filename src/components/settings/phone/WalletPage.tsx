"use client";

// Settings, Wallet, on the phone: what the account is worth, the way in and the way out, the two
// addresses money can be sent to, and the ones that are only shown on the profile. Every way of
// moving money is a drawer the profile has already (profile/phone/AddCash, MoreCash).

import { useCallback, useEffect, useState } from "react";
import { Link2, QrCode } from "lucide-react";
import type { OtherWallet } from "@/app/(app)/settings/wallet/useOtherWallets";
import { useIdleWarm, warmableLazy } from "@/components/dock/warmableLazy";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import type { Held } from "@/components/profile/phone/book";
import { cardOf } from "@/components/profile/phone/chartOf";
import f from "@/components/profile/phone/funds.module.css";
import { useDepositAddress } from "@/components/profile/phone/useDepositAddress";
import { useOwnWorth } from "@/components/profile/phone/useOwnWorth";
import { splitUsd } from "@/components/profile/phone/worthMath";
import c from "@/components/rewards/phone/controls.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { copyText } from "@/components/token/phone/copyText";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { usePrivySdkStatus, usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { encodeQr, qrPath } from "@/lib/qr/encode";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { CopyIcon } from "./CopyIcon";
import { OtherWallets } from "./OtherWallets";
import { Group, Over, Row, SettingsFrame } from "./SettingsFrame";
import s from "./settings.module.css";

const Add = warmableLazy(
  () => import("@/components/profile/phone/AddCash"),
  (m) => m.AddCash
);
const More = warmableLazy(
  () => import("@/components/profile/phone/MoreCash"),
  (m) => m.MoreCash
);

/** Robinhood first (founder, 2026-12-24). Its address is the same on every other network of its kind. */
const NETWORKS = [
  { chain: "robinhood", name: "Robinhood" },
  { chain: "solana", name: "Solana" },
] as const;
type Network = (typeof NETWORKS)[number];

function Address({ network, onCode }: { network: Network; onCode: () => void }) {
  const found = useDepositAddress(network.chain);
  const { ready } = usePrivySnapshot();
  const sdk = usePrivySdkStatus();
  // The server knows no address, and the page's first draw is the server's.
  const [awake, setAwake] = useState(false);
  useEffect(() => setAwake(true), []);
  const address = awake ? found : null;
  // Until the wallet has answered, nothing is said about it.
  const none = awake && (ready || sdk === "failed" || sdk === "disabled");
  return (
    <div className={cn(s.row, s.address)}>
      <button type="button" className={s.addressOf} aria-haspopup="dialog" disabled={!address} onClick={onCode}>
        <ChainPlate chain={network.chain} size={36} className="!rounded-[9px]" />
        <span className={s.pickWords}>
          <span className={cn(s.pickName, "block")}>{network.name}</span>
          <span className={s.pickUnder}>{address ? shortWallet(address) : none ? "Being set up" : <>&nbsp;</>}</span>
        </span>
      </button>
      {address ? (
        <>
          <CopyIcon text={address} name={`the ${network.name} address`} />
          <button type="button" className={s.icon} aria-haspopup="dialog" aria-label={`The ${network.name} address as a code`} onClick={onCode}>
            <QrCode size={19} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </>
      ) : null}
    </div>
  );
}

/** The address whole, and as a code to scan: what Add cash shows of it, without a deposit in mind. */
function Code({ network, onClose }: { network: Network; onClose: () => void }) {
  const address = useDepositAddress(network.chain);
  const [copied, setCopied] = useState(false);
  const code = address ? encodeQr(address) : null;
  const copy = async () => {
    if (!address || !(await copyText(address))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_600);
  };
  return (
    <Over>
      <ChartSheet title={network.name} onClose={onClose} wide>
        <div className={f.address}>
          {code ? (
            <svg className={f.code} viewBox={`-3 -3 ${code.length + 6} ${code.length + 6}`} shapeRendering="crispEdges" role="img" aria-label="Your address as a code">
              <path d={qrPath(code)} fill="#000" />
            </svg>
          ) : null}
          <p className={f.chars}>{address}</p>
          <button type="button" className={f.copy} onClick={() => void copy()}>
            {copied ? "Copied" : "Copy address"}
          </button>
        </div>
      </ChartSheet>
    </Over>
  );
}

export function WalletPage({
  username,
  xHandle,
  outside,
  others,
  book,
}: {
  username: string;
  xHandle: string | null;
  /** A Solana wallet from before Sigma made its own. */
  outside: string | null;
  others: Record<OtherWallet, string | null>;
  /** The sample's, under the Demo switch. */
  book: { valueUsd: number; cashUsd: number } | null;
}) {
  const worth = useOwnWorth();
  const usd = book?.valueUsd ?? worth.totalUsd;
  const cash = book?.cashUsd ?? worth.cashUsd;
  const figure = usd === null ? null : splitUsd(usd);
  const wallet = useSigmaWallet();
  const [drawer, setDrawer] = useState<"add" | "out" | Network | null>(null);
  const close = useCallback(() => setDrawer(null), []);
  const [buying, setBuying] = useState<DoorAsk | null>(null);
  const buy = useCallback((on: Held) => {
    setDrawer(null);
    warmDoor(on.assetClass === "PERP");
    setBuying(cardOf(on));
  }, []);
  useIdleWarm([Add.warm, More.warm]);
  return (
    <SettingsFrame title="Wallet" from="/settings">
      <section className={s.balance} aria-label="Balance">
        <p className={s.figure}>
          {figure ? (
            <>
              {figure.whole}
              <span className={s.cents}>{figure.cents}</span>
            </>
          ) : (
            <span className={s.cents} role="status" aria-label="Loading">
              —
            </span>
          )}
        </p>
        <p className={s.figureUnder}>{cash === null ? <>&nbsp;</> : `${money(cash)} cash`}</p>
        <div className={s.acts}>
          <button type="button" className={cn(c.quiet, c.quietGo, s.go)} aria-haspopup="dialog" onClick={() => setDrawer("add")}>
            Add cash
          </button>
          <button type="button" className={cn(c.quiet, s.go)} aria-haspopup="dialog" onClick={() => setDrawer("out")}>
            Cash out
          </button>
        </div>
      </section>

      <Group name="Addresses">
        {NETWORKS.map((n) => (
          <Address key={n.chain} network={n} onCode={() => setDrawer(n)} />
        ))}
        <Row mark={<Link2 size={20} />} tile name="Connect a wallet" onClick={() => void wallet.connectViaWalletConnect()} />
      </Group>
      <OtherWallets initial={others} solana={outside} />

      {drawer === "add" ? <Add.Component onToken={buy} onClose={close} /> : null}
      {drawer === "out" ? <More.Component cashUsd={book?.cashUsd ?? null} username={username} xHandle={xHandle} out onClose={close} /> : null}
      {drawer !== null && typeof drawer === "object" ? <Code network={drawer} onClose={close} /> : null}
      {buying ? <Door.Component ask={buying} onGone={() => setBuying(null)} /> : null}
    </SettingsFrame>
  );
}
