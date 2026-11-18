// Automated limit orders — rules the USER writes and opts into. Max AI runs
// a rule; it never chooses one. Every asset class shares this model; only the
// venue that would carry the order differs.
import type { DetectionKind } from "@/features/max-ai/types";

export type AssetClass = "perps" | "memes" | "stocks" | "nfts";

export type Trigger =
  | { kind: "price"; when: "at-or-below" | "at-or-above"; price: number }
  /** Fires when this chart pattern is detected at or above a confidence. */
  | { kind: "pattern"; pattern: DetectionKind; minConfidence: number };

export interface Rule {
  id: string;
  assetClass: AssetClass;
  symbol: string;
  side: "buy" | "sell";
  trigger: Trigger;
  /** The limit price of the order the rule would place. */
  limitPrice: number;
  sizeUsd: number;
  /** One-shot: a rule disarms itself the first time it fires. */
  armed: boolean;
  createdAt: number;
}

export interface Caps {
  /** Largest single order a rule may place, USD. */
  perOrderUsd: number;
  /** Most that all rules together may place in a rolling 24h, USD. */
  dailyUsd: number;
  maxRules: number;
}

export const DEFAULT_CAPS: Caps = { perOrderUsd: 100, dailyUsd: 500, maxRules: 10 };
/** Hard ceilings for the testnet pass — the caps inputs cannot exceed these. */
export const CAP_CEILING: Caps = { perOrderUsd: 1000, dailyUsd: 5000, maxRules: 25 };

export interface LogEntry {
  id: string;
  at: number;
  ruleId: string;
  /** dry-run: nothing was sent. blocked: a cap or the kill switch stopped it. */
  outcome: "dry-run" | "blocked";
  text: string;
  sizeUsd: number;
}

export interface AutomationState {
  /** Off until the user turns it on. Nothing evaluates while false. */
  optedIn: boolean;
  /** Kill switch. While true no rule fires and none can be armed. */
  killed: boolean;
  caps: Caps;
  rules: Rule[];
  log: LogEntry[];
}

export const EMPTY_STATE: AutomationState = {
  optedIn: false,
  killed: false,
  caps: DEFAULT_CAPS,
  rules: [],
  log: [],
};
