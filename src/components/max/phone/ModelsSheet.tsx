"use client";

// The models that can stand behind Max, a card each: whose it is, what it may do, and the money in
// it. The drawing is the wallets' (wallets/phone/Wallets, signed off 2026-12-25), with a wallet
// for each of them: "each connected model gets its own isolated wallet that the user funds"
// (founder, 2026-12-30).
//
// As with the networks in a phone's own settings, a tap on a card works with that one and goes back
// to the conversation; its arrow, or a tap on the one in use, opens what is behind it.

import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import { ConnectApps } from "@/components/profile/phone/ConnectApps";
import { theReader } from "@/components/profile/phone/reader";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import w from "@/components/wallets/phone/wallets.module.css";
import { APP_LABEL, isKeyProvider } from "@/lib/connected-apps/providers";
import type { ModelCard, ModelId } from "@/lib/max/agent/types";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { ActivitySheet } from "./ActivitySheet";
import { ModelMark } from "./ModelMark";
import { ModelSheet } from "./ModelSheet";
import m from "./max.module.css";
import type { Draft } from "./rules";
import { modelOf, shortUsd } from "./turn";
import { linked, pick, readModels, useMax } from "./useMax";

function Row({ card, using, onUse, onOpen, onConnect }: { card: ModelCard; using: boolean; onUse: () => void; onOpen: () => void; onConnect: () => void }) {
  const { model, connected, wallet, rules, paused } = card;
  const name = APP_LABEL[model];
  // A tap works with it, where there is something to work with and it is not the one already.
  const use = connected && wallet !== null && !using;
  // What is in a wallet stays within reach, connected or not.
  const openable = connected || wallet !== null;
  const open = openable ? onOpen : onConnect;
  return (
    <div className={cn(w.wallet, using && w.using, m.model)}>
      <button type="button" className={m.modelMain} aria-label={use ? `Work with ${name}` : `${openable ? "Open" : "Connect"} ${name}`} onClick={use ? onUse : open}>
        <span className={w.mark} aria-hidden="true">
          <ModelMark model={model} />
        </span>
        <span className={w.name}>
          {name}
          {using ? <span className={w.tag}>In use</span> : null}
        </span>
        {wallet ? <span className={w.usd}>{wallet.usd === null ? "—" : money(wallet.usd)}</span> : <span className={m.modelAct}>{connected ? "Set up" : "Connect"}</span>}
        {wallet && !connected ? <span className={w.under}>Not connected</span> : wallet && rules ? <span className={w.under}>{paused ? "Paused" : `${shortUsd(rules.positionUsd)} a position · ${shortUsd(rules.dayLossUsd)} a day`}</span> : null}
      </button>
      <button type="button" className={m.modelMore} aria-haspopup="dialog" aria-label={`${name} wallet`} onClick={open}>
        <ChevronRight className={w.arrow} size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

type At = { at: "list" } | { at: "connect" | "model" | "activity"; model: ModelId };
const LIST: At = { at: "list" };

/** `first`: opened on one of them, by a page that has the list itself (settings/phone/ModelWallets).
 *  Back from there is back to that page. */
export function ModelsSheet({ first, hidden, onChart, onClose }: { first?: ModelId; /** A chart opened from it is up. */ hidden: boolean; onChart: (on: ChartOf) => void; onClose: () => void }) {
  const { models, failed, picked } = useMax();
  const [at, setAt] = useState<At>(() => {
    const card = first && models?.models.find((x) => x.model === first);
    return card ? { at: card.connected || card.wallet ? "model" : "connect", model: card.model } : LIST;
  });
  // What was typed and not saved yet is still there after a look at a chart.
  const [draft, setDraft] = useState<Draft | null>(null);
  const list = useCallback(() => {
    setDraft(null);
    if (first) onClose();
    else setAt(LIST);
  }, [first, onClose]);
  if (hidden) return null;

  const using = modelOf(models, picked)?.model ?? null;
  const card = at.at === "list" ? null : (models?.models.find((x) => x.model === at.model) ?? null);
  const open = (model: ModelId) => setAt({ at: "model", model });
  /** Back from connecting. One that is connected now still has to be set up: that is next. */
  const connected = async (model: ModelId, just = false) => {
    if (!first) list();
    const now = (await (just ? linked(model) : readModels()))?.models.find((x) => x.model === model);
    if (now?.connected && !now.wallet) setAt((was) => (was.at === "list" || first ? { at: "model", model } : was));
    else if (first) list();
  };
  return createPortal(
    <div className={m.over}>
      {at.at === "connect" ? (
        <ConnectApps
          username={theReader()?.username ?? ""}
          xHandle={null}
          back={null}
          first={isKeyProvider(at.model) ? at.model : undefined}
          onLinked={(app) => void (app === at.model && connected(at.model, true))}
          onBack={() => void connected(at.model)}
          onClose={() => void connected(at.model)}
        />
      ) : at.at === "activity" ? (
        <ActivitySheet model={at.model} onChart={onChart} onBack={() => open(at.model)} onClose={onClose} />
      ) : card && models ? (
        <ModelSheet key={card.model} card={card} kinds={models.kinds} draft={draft} onDraft={setDraft} onChart={onChart} onActivity={() => setAt({ at: "activity", model: card.model })} onConnect={() => setAt({ at: "connect", model: card.model })} onBack={list} onClose={list} />
      ) : (
        <ChartSheet title="Models" onClose={onClose} wide>
          {models ? (
            <div className={w.list}>
              {models.models.map((x) => (
                <Row
                  key={x.model}
                  card={x}
                  using={x.model === using}
                  onUse={() => {
                    pick(x.model);
                    onClose();
                  }}
                  onOpen={() => open(x.model)}
                  onConnect={() => setAt({ at: "connect", model: x.model })}
                />
              ))}
            </div>
          ) : failed ? (
            <ReadAgain onAgain={() => void readModels()} />
          ) : (
            <WaitingRows rows={3} />
          )}
        </ChartSheet>
      )}
    </div>,
    document.body
  );
}
