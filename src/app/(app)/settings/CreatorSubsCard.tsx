"use client";

// Creator subscriptions — the creator-side settings card (settings
// page, under Membership). Toggle + monthly price + live subscriber
// count + estimated net revenue (gross minus the platform fee —
// creatorSubSplit math server-side, never re-derived here).
//
// States, all honest:
//   • not entitled → locked hint (needs a live Matrix badge or an
//     ACTIVE org — the same entitlement the API enforces)
//   • not migrated → disabled with a "coming online soon" note (503
//     NOT_MIGRATED from the PUT; pre-migration dev servers)
//   • configured → toggle + price editor; price changes note the
//     grandfathering rule so creators know existing subs keep their
//     old price.
//
// `demo` (dev previews) freezes the card on canned data — no fetch,
// no mutation.

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Loader2, Lock, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { PhoneWords } from "@/components/ui/PhoneWords";

export interface CreatorSubsState {
  migrated: boolean;
  entitled: boolean;
  enabled: boolean;
  priceUsd: number | null;
  subscriberCount: number;
  estMonthlyNetUsd: number;
  /** No payout wallet on the account. The fan side has treated
   *  CREATOR_WALLET_MISSING as a first-class blocker since day one
   *  ("this creator hasn't set up their wallet yet") while this card had
   *  no way to say it — so the creator's own screen showed a green
   *  success and nobody could buy. Optional: renders nothing until the
   *  settings route sends it, and the PUT error branch below covers the
   *  case where it doesn't. */
  payoutWalletMissing?: boolean;
}

export function CreatorSubsCard({ demo }: { demo?: CreatorSubsState }) {
  const [state, setState] = useState<CreatorSubsState | null>(demo ?? null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">(
    demo ? "ready" : "loading"
  );
  const [priceInput, setPriceInput] = useState(
    demo?.priceUsd != null ? String(demo.priceUsd) : ""
  );
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (demo) return;
    setPhase("loading");
    fetch("/api/creator-subs/settings")
      .then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(String(r.status)))
      )
      .then((data: CreatorSubsState) => {
        setState(data);
        if (data.priceUsd != null) setPriceInput(String(data.priceUsd));
        setPhase("ready");
      })
      .catch(() => setPhase("error"));
  }, [demo]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(enabled: boolean) {
    if (demo || !state) return;
    const priceUsd = Number(priceInput);
    setError(null);
    setNote(null);
    if (!Number.isFinite(priceUsd) || priceUsd < 1 || priceUsd > 500) {
      setError("Set a monthly price between $1 and $500.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/creator-subs/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled, priceUsd }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error === "NOT_MIGRATED"
            ? phoneLayoutNow()
              ? "Creator subscriptions aren't available right now."
              : "Creator subscriptions are coming online soon — settings can't be saved yet."
            : data.error === "NOT_ENTITLED"
              ? "You need a live Matrix badge or an active Gold org to enable this."
              : data.error === "CREATOR_WALLET_MISSING"
                ? "Set up your Sigma Wallet first — subscription payments are sent straight to it, so there's nowhere to pay you until it exists."
                : data.error === "PRICE_OUT_OF_BOUNDS"
                  ? "Set a monthly price between $1 and $500."
                  : "Couldn't save — try again."
        );
        if (data.error === "CREATOR_WALLET_MISSING") {
          setState((s) => (s ? { ...s, payoutWalletMissing: true } : s));
        }
        return;
      }
      setState((s) =>
        s
          ? {
              ...s,
              enabled: data.enabled,
              priceUsd: data.priceUsd,
              subscriberCount: data.subscriberCount,
              estMonthlyNetUsd: data.estMonthlyNetUsd,
              payoutWalletMissing: data.payoutWalletMissing,
            }
          : s
      );
      setNote(
        enabled
          ? data.payoutWalletMissing
            ? // Don't claim the Subscribe button works when the checkout
              // will refuse with CREATOR_WALLET_MISSING the moment a fan
              // opens it. Saved is true; sellable is not.
              "Saved — but nobody can subscribe yet: set up your Sigma Wallet so payments have somewhere to land."
            : state.enabled && state.priceUsd !== priceUsd
              ? "Saved. Existing subscribers keep their old price — only new subscriptions pay the new one."
              : "Creator subscriptions are ON — your profile now offers a Subscribe button."
          : "Creator subscriptions are OFF — existing subscribers keep access until their period ends."
      );
    } catch {
      setError("Network error — try again.");
    } finally {
      setSaving(false);
    }
  }

  if (phase === "loading") {
    return (
      <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-5 py-5 h-[120px] animate-pulse" />
    );
  }
  if (phase === "error" || !state) {
    return (
      <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-5 py-5 text-sm text-ink-300">
        Couldn&apos;t load creator subscriptions.{" "}
        <button
          type="button"
          onClick={load}
          className="font-bold text-white hover:text-green-300"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-5 py-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-extrabold text-white inline-flex items-center gap-2">
            <BadgeCheck size={16} className="text-green-400" />
            Creator subscriptions
          </h3>
          <p className="text-[12px] text-ink-400 mt-0.5 leading-relaxed">
            Charge a monthly USDC price for subscriber-only posts and
            live rooms. You keep 93% — paid straight to your Sigma
            Wallet, per payment, on-chain.
          </p>
        </div>
        {/* Toggle — disabled until entitled + migrated. */}
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          disabled={saving || !state.entitled || !state.migrated}
          onClick={() => void save(!state.enabled)}
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full border transition-colors",
            state.enabled
              ? "bg-green-500/90 border-green-400"
              : "bg-ink-800 border-ink-600",
            (!state.entitled || !state.migrated) &&
              "opacity-40 cursor-not-allowed"
          )}
        >
          <span
            className={cn(
              "absolute top-1/2 -translate-y-1/2 h-4.5 w-4.5 rounded-full bg-white transition-all",
              state.enabled ? "left-[22px]" : "left-[3px]",
              "h-[18px] w-[18px]"
            )}
          />
        </button>
      </div>

      {!state.entitled ? (
        <p className="text-[12px] text-ink-400 flex items-start gap-1.5">
          <Lock size={12} className="mt-0.5 shrink-0 text-ink-500" />
          Requires a live badge — Matrix ($18/mo) or an active Gold
          organization. Get one from the badges storefront, then come
          back here.
        </p>
      ) : !state.migrated ? (
        <p className="text-[12px] text-ink-400 flex items-start gap-1.5">
          <Lock size={12} className="mt-0.5 shrink-0 text-ink-500" />
          <PhoneWords
            desk="Creator subscriptions are coming online soon — this switch unlocks once the rollout completes."
            phone="Creator subscriptions aren't available right now."
          />
        </p>
      ) : (
        <>
          <div className="flex items-end gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-ink-500 mb-1">
                Monthly price (USD)
              </label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-ink-400">
                  $
                </span>
                <input
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  inputMode="decimal"
                  placeholder="5"
                  className="w-28 h-9 rounded-lg bg-ink-900 border border-ink-700 pl-6 pr-2 text-[13px] font-bold text-white tabular-nums outline-none focus:border-green-400/50 transition"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => void save(state.enabled)}
              disabled={saving}
              className="h-9 px-3.5 rounded-lg bg-green-500 hover:bg-green-400 text-black text-[12px] font-extrabold transition disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 size={12} className="animate-spin" />}
              Save
            </button>
            <div className="ml-auto text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-ink-500 inline-flex items-center gap-1">
                <Users size={10} />
                Subscribers
              </div>
              <div className="text-[15px] font-extrabold text-white tabular-nums">
                {state.subscriberCount}
                {state.enabled && state.priceUsd != null && (
                  <span className="text-[11px] font-bold text-green-300">
                    {" "}
                    · ~$
                    {state.estMonthlyNetUsd.toLocaleString(undefined, {
                      maximumFractionDigits: 2,
                    })}
                    /mo net
                  </span>
                )}
              </div>
            </div>
          </div>
          {state.payoutWalletMissing && (
            <p
              role="alert"
              className="text-[12px] text-amber-300 flex items-start gap-1.5"
            >
              <Wallet size={12} className="mt-0.5 shrink-0" />
              No payout wallet on your account — subscription payments go
              straight to your Sigma Wallet, so until you set one up the
              checkout refuses every purchase and your subscribers tile
              stays at zero.
            </p>
          )}
          <p className="text-[11px] text-ink-500 leading-relaxed">
            $1–$500. Price changes never touch existing subscribers —
            they keep the price they signed up at.
          </p>
        </>
      )}

      {error && <p className="text-[12px] text-red-400">{error}</p>}
      {note && <p className="text-[12px] text-green-300">{note}</p>}
    </div>
  );
}
