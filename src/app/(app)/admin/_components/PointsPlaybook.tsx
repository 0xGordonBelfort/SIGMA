"use client";

// Points Playbook — single editable surface for the entire point /
// diamond reward economy. Every user-facing action that earns
// points has a row here with a numeric input the founder can tune
// live. Grouped into four categories (Engagement / Streaming /
// Predictions / Creator Tokens) so the founder can reason about
// each pillar separately without scanning a flat 12-item list.
//
// Today this is local state — the underlying PointsConfig /
// PointsLedger tables ship later. When persistence lands the
// component swaps its initial values from a fetch and the save
// handler from a console.log to a POST against /api/admin/points-
// config. Zero UI work.
//
// Visual language: cue-card chrome (rounded-2xl, ink-700/80
// borders), 10px uppercase eyebrow labels with 0.14em tracking,
// numeric inputs that use the same green-focus + inset-well
// pattern as the rest of the redesigned admin surfaces.

import { useState } from "react";
import {
  Award,
  Check,
  Coins,
  Heart,
  MessageSquare,
  Mic,
  Radio,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  POINTS,
  TRADE_DIAMONDS_PER_USD,
  SELL_DIAMONDS_PER_USD,
} from "@/lib/points";

type Category = "Engagement" | "Streaming" | "Thesis Markets" | "Creator Tokens";

interface PointAction {
  id: string;
  category: Category;
  label: string;
  description: string;
  defaultValue: number;
  unit?: string; // e.g. "/hr", "/$"
  icon: React.ReactNode;
  /** Whether computePointsForUser actually pays this today.
   *
   *  Load-bearing honesty flag. Seven of these rows describe mechanics that
   *  exist nowhere in the codebase — a founder tuning "Launch a token · 500"
   *  is tuning a number no code reads, against an accrual that never fires
   *  (points.ts has no launch term and never reads TokenLaunch at all).
   *  Rows marked false render a "not wired" chip and a disabled input, so this
   *  surface stops reading as authoritative about rates it cannot pay. */
  wired: boolean;
}

// Default playbook — the rates we ship with. Anything the founder
// edits writes to local state (and, later, to the server). Reset
// rolls back to these values.
const DEFAULT_PLAYBOOK: PointAction[] = [
  // ── Engagement ─────────────────────────────────────────────
  {
    id: "like_post",
    category: "Engagement",
    label: "Like a post",
    description: "Tap heart on another user's post",
    defaultValue: POINTS.LIKE,
    icon: <Heart size={13} />,
    wired: true,
  },
  {
    id: "comment_post",
    category: "Engagement",
    label: "Comment on a post",
    description: "Reply with text",
    defaultValue: POINTS.COMMENT,
    icon: <MessageSquare size={13} />,
    wired: true,
  },
  {
    id: "repost",
    category: "Engagement",
    label: "Repost",
    description: "Boost someone's content",
    defaultValue: POINTS.REPOST,
    icon: <RotateCcw size={13} />,
    wired: true,
  },
  {
    id: "receive_like",
    category: "Engagement",
    label: "Receive a like",
    // Derived like its three siblings. This was left at a literal 2 while
    // points.ts pays POINTS.LIKE (=1) to the LIKER — the same drift the pass
    // was meant to remove.
    description: "Your post gets a heart",
    defaultValue: POINTS.LIKE,
    icon: <Sparkles size={13} />,
    wired: true,
  },
  // ── Streaming ──────────────────────────────────────────────
  {
    id: "host_live",
    category: "Streaming",
    label: "Host a live space",
    description: "Earned per hour broadcasted",
    defaultValue: 50,
    unit: "/hr",
    icon: <Radio size={13} />,
    wired: false,
  },
  {
    id: "attend_live",
    category: "Streaming",
    label: "Attend a live space",
    description: "Earned per hour as a listener",
    defaultValue: 10,
    unit: "/hr",
    icon: <Mic size={13} />,
    wired: false,
  },
  {
    id: "super_chat",
    category: "Streaming",
    label: "Send a super chat",
    description: "Per $1 spent on super chats",
    defaultValue: 25,
    unit: "/$",
    icon: <Award size={13} />,
    wired: false,
  },
  // ── Predictions ────────────────────────────────────────────
  {
    id: "place_bet",
    category: "Thesis Markets",
    label: "Place a bet",
    description: "Per $1 traded on a thesis market",
    defaultValue: 5,
    unit: "/$",
    icon: <Target size={13} />,
    wired: false,
  },
  {
    id: "win_prediction",
    category: "Thesis Markets",
    label: "Win a prediction",
    description: "Bet resolves in your favor",
    defaultValue: 100,
    icon: <Trophy size={13} />,
    wired: false,
  },
  {
    id: "create_market",
    category: "Thesis Markets",
    label: "Create a market",
    description: "Market successfully resolves",
    defaultValue: 200,
    icon: <Sparkles size={13} />,
    wired: false,
  },
  // ── Creator Tokens ─────────────────────────────────────────
  {
    id: "launch_token",
    category: "Creator Tokens",
    label: "Launch a token",
    description: "Confirmed on-chain Fair Launch",
    defaultValue: 500,
    icon: <Coins size={13} />,
    wired: false,
  },
  {
    id: "trade_sigma_token",
    category: "Creator Tokens",
    label: "Trade a Sigma token",
    // Derived from the engine's own constant, never hardcoded — this row
    // previously read "3 /$" against a shipped rate of 4, and then 0.2, so a
    // literal here drifts silently and the surface reads as authoritative.
    // Sells are a DIFFERENT rate (25% of this), so the old "buy/sell" copy
    // stated one number for two rates.
    description: `Per $1 of BUY volume — sells earn ${SELL_DIAMONDS_PER_USD}/$`,
    defaultValue: TRADE_DIAMONDS_PER_USD,
    unit: "/$",
    icon: <Wallet size={13} />,
    wired: true,
  },
  {
    id: "hold_token_7d",
    category: "Creator Tokens",
    label: "Hold a token 7 days",
    description: "Diamond hands bonus, per token",
    defaultValue: 50,
    icon: <Users size={13} />,
    wired: false,
  },
];

const CATEGORY_ORDER: Category[] = [
  "Engagement",
  "Streaming",
  "Thesis Markets",
  "Creator Tokens",
];

export function PointsPlaybook() {
  const [values, setValues] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        DEFAULT_PLAYBOOK.map((a) => [a.id, a.defaultValue])
      )
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function update(id: string, raw: string) {
    const n = Math.max(0, Math.min(100_000, Number(raw) || 0));
    setValues((prev) => ({ ...prev, [id]: n }));
    setDirty(true);
    setSaved(false);
  }

  function reset() {
    setValues(
      Object.fromEntries(DEFAULT_PLAYBOOK.map((a) => [a.id, a.defaultValue]))
    );
    setDirty(false);
    setSaved(false);
  }

  function save() {
    // NOT A SAVE. There is no PointsConfig table and no
    // /api/admin/points-config route — this has always been a setTimeout plus
    // a console.info, and the "Saved" tick was indistinguishable from a real
    // write. The copy now says local-only instead of implying persistence.
    setSaving(true);
    window.setTimeout(() => {
      setSaving(false);
      setDirty(false);
      setSaved(true);
      // eslint-disable-next-line no-console
      console.info("[PointsPlaybook] local only — not persisted:", values);
    }, 400);
  }

  return (
    <div className="space-y-5">
      {CATEGORY_ORDER.map((cat) => (
        <div key={cat}>
          <div className="flex items-center gap-2 mb-2.5">
            <span
              className="text-[10.5px] uppercase font-bold text-ink-200"
              style={{ letterSpacing: "0.14em" }}
            >
              {cat}
            </span>
            <div className="flex-1 h-px bg-gradient-to-r from-ink-700/60 via-ink-700/30 to-transparent" />
          </div>
          <div className="space-y-1.5">
            {DEFAULT_PLAYBOOK.filter((a) => a.category === cat).map((a) => (
              <PlaybookRow
                key={a.id}
                action={a}
                value={values[a.id]}
                onChange={(v) => update(a.id, v)}
              />
            ))}
          </div>
        </div>
      ))}

      {/* Save bar — sticks the action affordance to the bottom of
          the card so the founder can tweak many rates and hit save
          once. */}
      <div className="flex items-center justify-between gap-2 pt-3 mt-1 border-t border-ink-800/60">
        <div className="text-[11.5px] text-ink-400">
          {dirty ? (
            <span className="text-amber-300 font-bold">
              Unsaved changes
            </span>
          ) : saved ? (
            <span className="text-green-300 font-bold inline-flex items-center gap-1">
              <Check size={12} /> Saved
            </span>
          ) : (
            "Local only — no PointsConfig table exists yet. Wired rates come from src/lib/points.ts."
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={reset}
            disabled={saving}
            className="text-[12px] font-bold text-ink-300 hover:text-white px-3 py-1.5 rounded-full border border-ink-700/70 hover:border-ink-600 bg-ink-900/40 hover:bg-ink-900/70 transition disabled:opacity-50"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!dirty || saving}
            className={cn(
              "text-[12px] font-extrabold tracking-tight px-4 py-1.5 rounded-full transition inline-flex items-center gap-1.5",
              dirty && !saving
                ? "bg-gradient-to-b from-green-400 to-green-500 text-black border border-green-300/60 hover:from-green-300 hover:to-green-400"
                : "bg-ink-900/60 text-ink-500 border border-ink-700/70 cursor-not-allowed"
            )}
            style={
              dirty && !saving
                ? {
                    boxShadow:
                      "0 6px 16px -6px rgba(74, 222, 128, 0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
                  }
                : undefined
            }
          >
            {saving ? "Saving…" : "Save playbook"}
          </button>
        </div>
      </div>
    </div>
  );
}

function PlaybookRow({
  action,
  value,
  onChange,
}: {
  action: PointAction;
  value: number;
  onChange: (raw: string) => void;
}) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-[12px] border border-ink-700/70 bg-ink-900/40 hover:border-ink-600/80 transition">
      <span
        className="shrink-0 inline-flex items-center justify-center h-8 w-8 rounded-full bg-ink-800/70 border border-ink-700/70 text-ink-300"
        aria-hidden
      >
        {action.icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[13px] font-bold text-white truncate">
            {action.label}
          </span>
          {/* An unwired row has no accrual path anywhere in points.ts. Saying
              so beside the rate is the difference between a playbook and a
              wishlist. */}
          {!action.wired && (
            <span
              title="No accrual path exists for this action yet — this rate pays nothing."
              className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide bg-amber-400/15 text-amber-300"
            >
              Not wired
            </span>
          )}
        </div>
        <div className="text-[11px] text-ink-400 truncate mt-0.5">
          {action.description}
        </div>
      </div>
      <div className="relative shrink-0 w-[96px]">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={value}
          disabled={!action.wired}
          title={action.wired ? undefined : "Nothing reads this value yet."}
          onChange={(e) => onChange(e.target.value)}
          className="w-full h-9 rounded-[10px] bg-ink-950 border border-ink-700/80 px-3 pr-12 text-[13px] font-extrabold tabular-nums text-white text-right focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 transition"
        />
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-ink-400 uppercase tracking-wider pointer-events-none">
          pts{action.unit ?? ""}
        </span>
      </div>
    </div>
  );
}
