"use client";
import { useCallback, useEffect, useState } from "react";
import { evaluate, type MarketRead } from "./engine";
import { CAP_CEILING, EMPTY_STATE, type AutomationState, type Caps, type Rule } from "./types";

const KEY = "sigma:automation:v1";
const SYNC = "sigma:automation-change";

function read(): AutomationState {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? { ...EMPTY_STATE, ...(JSON.parse(raw) as AutomationState) } : EMPTY_STATE;
  } catch {
    return EMPTY_STATE;
  }
}

/** Automation state, shared by every panel on the page and kept across
 *  reloads. Rules, caps and the log hold no secrets — only what the user typed. */
export function useAutomation() {
  const [state, setState] = useState<AutomationState>(EMPTY_STATE);

  useEffect(() => {
    const sync = () => setState(read());
    sync();
    window.addEventListener(SYNC, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((fn: (s: AutomationState) => AutomationState) => {
    const next = fn(read());
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* storage blocked — state lives for this view only */
    }
    setState(next);
    window.dispatchEvent(new Event(SYNC));
  }, []);

  return {
    state,
    setOptedIn: (on: boolean) => update((s) => ({ ...s, optedIn: on })),
    /** Kill switch: stop everything and disarm every rule. Re-arming is a
     *  deliberate act, rule by rule. (The trading pass adds the venue side:
     *  cancel-all, revoke agent, scheduleCancel.) */
    kill: () =>
      update((s) => ({
        ...s,
        killed: true,
        rules: s.rules.map((r) => ({ ...r, armed: false })),
      })),
    resume: () => update((s) => ({ ...s, killed: false })),
    setCaps: (caps: Partial<Caps>) =>
      update((s) => ({
        ...s,
        caps: {
          perOrderUsd: Math.min(caps.perOrderUsd ?? s.caps.perOrderUsd, CAP_CEILING.perOrderUsd),
          dailyUsd: Math.min(caps.dailyUsd ?? s.caps.dailyUsd, CAP_CEILING.dailyUsd),
          maxRules: Math.min(caps.maxRules ?? s.caps.maxRules, CAP_CEILING.maxRules),
        },
      })),
    addRule: (rule: Omit<Rule, "id" | "createdAt" | "armed">) =>
      update((s) =>
        s.rules.length >= s.caps.maxRules || rule.sizeUsd > s.caps.perOrderUsd
          ? s
          : {
              ...s,
              rules: [
                { ...rule, id: `r${Date.now().toString(36)}`, createdAt: Date.now(), armed: !s.killed },
                ...s.rules,
              ],
            }
      ),
    removeRule: (id: string) => update((s) => ({ ...s, rules: s.rules.filter((r) => r.id !== id) })),
    setArmed: (id: string, armed: boolean) =>
      update((s) => ({
        ...s,
        rules: s.rules.map((r) => (r.id === id ? { ...r, armed: armed && !s.killed } : r)),
      })),
    /** Feed the engine a fresh market read. */
    tick: (market: MarketRead) => update((s) => evaluate(s, market, Date.now())),
  };
}
