"use client";

// What only this device can do for a model: make its wallet, sign with it, and
// move the person's own dollars into it and out again. Everything else is the
// server's (types.ts has who does what).
//
// Whatever is thrown here is an Error whose message can be shown as it stands.

import { useMemo, useRef } from "react";
import { refusalWords } from "@/components/profile/phone/cashOut";
import { useWithdraw } from "@/lib/execution/useWithdraw";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import type { PerpDone, PerpJob } from "./perps/types";
import { isModelId, type Job, type ModelCard, type ModelId, type SetUpAnswer } from "./types";
import { notAdded } from "./words";

export interface Hands {
  /** Give this model a wallet of its own. Nobody is asked anything. */
  setUp(model: ModelId): Promise<ModelCard>;
  /** Sign a job's bytes with the wallet it names, and give them back signed. */
  sign(job: Extract<Job, { do: "sign" }>): Promise<string>;
  /** From the person's balance into this model's wallet. Done when it is there. */
  addMoney(card: ModelCard, usd: number): Promise<void>;
  /** What a perp job asks of this device. It never throws for the exchange's sake. */
  perp(job: PerpJob): Promise<PerpDone>;
  /** From the person's perps account into this model's, or back. The account is made with the
   *  first dollars. `usd`: null for all that is free. Done when it is there: what was moved. */
  movePerps(card: ModelCard, way: "in" | "out", usd: number | null): Promise<number>;
}

const NO_WALLET = "Couldn't set up the wallet. Try again in a moment.";
/** Its maker needs a moment until everybody knows of a wallet. */
const ASK_AGAIN_MS = [1_000, 2_000, 3_000];
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const base64Of = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));

/** Ask for this model's wallet. */
async function ask(model: ModelId, identityToken: string): Promise<SetUpAnswer> {
  const res = await fetch("/api/max/agents", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, identityToken }),
  }).catch(() => null);
  const said = (await res?.json().catch(() => null)) as (Partial<{ card: ModelCard; make: true; message: string }> & object) | null | undefined;
  if (res?.ok && said?.card && isModelId(said.card.model)) return { card: said.card };
  if (res?.ok && said?.make) return { make: true };
  throw new Error((res && res.status < 500 && said?.message) || NO_WALLET);
}

/** One at a time for each model: a second tap is the first one's. And a wallet that was
 *  made and never given away is the next one's, so there is never one too many. */
const settingUp = new Map<ModelId, Promise<ModelCard>>();

export function useHands(): Hands {
  const { signSolanaTransaction, signHyperliquidTestnetApproval, modelWallets } = usePrivySnapshot();
  const { withdraw } = useWithdraw();
  const now = useRef({ signSolanaTransaction, signHyperliquidTestnetApproval, modelWallets, withdraw });
  now.current = { signSolanaTransaction, signHyperliquidTestnetApproval, modelWallets, withdraw };

  return useMemo((): Hands => {
    const token = () =>
      now.current.modelWallets.token().catch((): never => {
        throw new Error(NO_WALLET);
      });
    async function setUp(model: ModelId): Promise<ModelCard> {
      const first = await ask(model, await token());
      if ("card" in first) return first.card;
      await now.current.modelWallets.make().catch((): never => {
        throw new Error(NO_WALLET);
      });
      for (const ms of ASK_AGAIN_MS) {
        const then = await ask(model, await token());
        if ("card" in then) return then.card;
        await pause(ms);
      }
      throw new Error(NO_WALLET);
    }
    return {
      setUp(model) {
        const on = settingUp.get(model) ?? setUp(model).finally(() => settingUp.delete(model));
        settingUp.set(model, on);
        return on;
      },
      async sign({ transaction, address }) {
        // Just after the page opened the wallet may still be on its way. Nothing was signed
        // then, so it is asked again.
        for (const ms of [...ASK_AGAIN_MS, 0]) {
          try {
            return base64Of(await now.current.signSolanaTransaction({ transaction: bytesOf(transaction), address }));
          } catch (e) {
            if (!ms || !(e instanceof Error && /PRIVY_SDK_NOT_MOUNTED|SOLANA_WALLET_NOT_FOUND/.test(e.message))) break;
            await pause(ms);
          }
        }
        throw new Error("That didn't go through.");
      },
      async addMoney(card, usd) {
        if (!card.wallet) throw new Error("Set up its wallet first.");
        const out = await now.current.withdraw({ chain: "solana", amountMicroUsd: String(Math.round(usd * 100) * 10_000), destination: card.wallet.solana });
        if (!out.ok) throw new Error(notAdded(out, usd) ?? refusalWords(out, "solana"));
      },
      async perp(job) {
        const { perp } = await import("./perps/hand");
        return perp(job, (o) => now.current.signHyperliquidTestnetApproval(o));
      },
      async movePerps({ model, wallet }, way, usd) {
        const { slide } = await import("./perps/hand");
        const { token, makeEvm, move } = now.current.modelWallets;
        return slide({ model, account: wallet?.evm ?? null, way, usd }, { token, makeEvm, move });
      },
    };
  }, []);
}
