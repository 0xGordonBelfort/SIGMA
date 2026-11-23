"use client";
// A position's TP / SL EDITOR, shared by the position card (PositionCards)
// and the chart's TP / SL chip (ChartPositionChips): one validation
// (levelProblem), one save, one set of result wording — so the two doors can
// never disagree about what is a valid level or what a reply means.
//   - useTpslEditor: the open/closed state, the two typed levels, their
//     problems, the result line and save().
//   - TpslForm: the two fields, Save and Cancel.
//   - TpslResultLine: "TP/SL set." / "Not set: …".
// Save sends the market, the two prices and the ids of the triggers the
// caller SHOWED (only those are replaced); the position's size and side are
// read at send time and the levels are placed reduce-only for the whole
// position (hl/exec.ts setPositionTpsl). It goes through the one send lock
// (sendGuard.ts) every position control shares.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from "react";
import { cn } from "@/features/max-ai/host";
import { COLUMN_BUTTON, COLUMN_INPUT, FOCUS_RING } from "./SidebarSection";
import type { SendGuard } from "./sendGuard";
import type { Testnet, TestnetPosition, TpslLevels } from "./useTestnet";

/** How long "TP/SL set." stays. A refusal stays until the next try. */
const DONE_MS = 4000;
/** A level further than this from the mark is a typing slip (the core's own
 *  MAX_TPSL_DISTANCE, hl/exec.ts, which refuses it again at send time). */
const MAX_TPSL_DISTANCE = 0.9;

const known = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/** Server and venue messages can name the venue; user-facing copy must not. */
export const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

/** A level as the text a field holds: plain decimals, never an exponent. */
const levelText = (n: number | null) => (known(n) && n > 0 ? n.toFixed(8).replace(/\.?0+$/, "") : "");
const digitsAndPoint = (raw: string) => raw.replace(/[^0-9.]/g, "");

/** What is wrong with one typed level, or null when it can stand (or is
 *  empty: an empty field means none). Same rules as the core: a number above
 *  zero, Take Profit above / Stop Loss below the mark for a long (reversed
 *  for a short), and not absurdly far. */
export function levelProblem(kind: "tp" | "sl", text: string, long: boolean, mark: number | null): string | null {
  if (text.trim() === "") return null;
  const name = kind === "tp" ? "Take Profit" : "Stop Loss";
  const n = Number(text);
  if (!Number.isFinite(n) || !(n > 0)) return `${name} must be a price above zero.`;
  if (!known(mark) || !(mark > 0)) return "No mark price yet.";
  const above = (kind === "tp") === long;
  if (above ? !(n > mark) : !(n < mark)) {
    return `${name} must be ${above ? "above" : "below"} the mark for a ${long ? "long" : "short"}.`;
  }
  if (Math.abs(n - mark) / mark > MAX_TPSL_DISTANCE) return `${name} is too far from the mark.`;
  return null;
}

export interface TpslResult {
  ok: boolean;
  text: string;
}

export function useTpslEditor({
  p,
  mark,
  levels,
  testnet,
  guard,
  owner,
}: {
  p: TestnetPosition;
  /** The mark the levels are checked against. */
  mark: number | null;
  /** The position's current levels as the caller SHOWS them (currentTpsl). */
  levels: { tp: number | null; sl: number | null; ids: readonly number[] };
  testnet: Testnet;
  guard: SendGuard;
  /** This editor's name in the shared lock (no two editors share one). */
  owner: string;
}) {
  const { state, setTpsl } = testnet;
  const long = p.size > 0;
  const [editing, setEditing] = useState(false);
  const [tpText, setTpText] = useState("");
  const [slText, setSlText] = useState("");
  const [result, setResult] = useState<TpslResult | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (doneTimer.current) clearTimeout(doneTimer.current);
    },
    []
  );
  // Setting a stop is new orders, so a halt or a not-enabled account (the
  // tester's eligibility included) stops it, as it stops Trade.
  const canEdit = state.enabled && !state.halted;
  const sending = guard.owner === owner;

  const tpProblem = levelProblem("tp", tpText, long, mark);
  const slProblem = levelProblem("sl", slText, long, mark);
  const problem = tpProblem ?? slProblem;

  const open = () => {
    setTpText(levelText(levels.tp));
    setSlText(levelText(levels.sl));
    setResult(null);
    setEditing(true);
  };

  const save = async () => {
    if (guard.locked() || !canEdit || problem) return;
    const want: TpslLevels = {
      takeProfit: tpText.trim() === "" ? null : Number(tpText),
      stopLoss: slText.trim() === "" ? null : Number(slText),
    };
    // What was shown when Save was pressed: only these are replaced.
    const shown = [...levels.ids];
    if (doneTimer.current) clearTimeout(doneTimer.current);
    await guard.run(owner, async () => {
      try {
        const r = await setTpsl(p.coin, want, shown);
        const out = r.tpsl as
          | { cancelled?: number; set?: { kind: "tp" | "sl"; ok: boolean; error?: string }[]; cancelError?: string }
          | undefined;
        const placed = out?.set ?? [];
        const failed = placed.filter((x) => !x.ok);
        if (r.ok && failed.length === 0 && out?.cancelError) {
          // The new levels stand; an earlier one could not be removed.
          setResult({ ok: false, text: `Set. ${withoutVenueName(out.cancelError)}` });
          setEditing(false);
        } else if (r.ok && failed.length === 0) {
          setResult({
            ok: true,
            text: placed.length ? "TP/SL set." : (out?.cancelled ?? 0) > 0 ? "TP/SL removed." : "Nothing to change.",
          });
          setEditing(false);
          doneTimer.current = setTimeout(() => {
            doneTimer.current = null;
            setResult(null);
          }, DONE_MS);
        } else {
          const why = r.ok
            ? [
                ...failed.map((x) => `${x.kind === "tp" ? "Take Profit" : "Stop Loss"}: ${x.error ?? "not accepted"}`),
                ...(out?.cancelError ? [out.cancelError] : []),
              ].join(" ")
            : (r.error ?? "no reason given");
          setResult({ ok: false, text: `Not set: ${withoutVenueName(why)}` });
        }
      } catch {
        // No answer either way, so "not set" would be a guess.
        setResult({ ok: false, text: "No reply from Sigma" });
      }
    });
  };

  return {
    editing,
    setEditing,
    open,
    tpText,
    setTpText,
    slText,
    setSlText,
    tpProblem,
    slProblem,
    problem,
    result,
    setResult,
    save,
    sending,
    canEdit,
    busy: guard.busy,
  };
}
export type TpslEditor = ReturnType<typeof useTpslEditor>;

/** The editor's fields and buttons. `onCancel` is Cancel and Escape. */
export function TpslForm({
  editor,
  onCancel,
  formRef,
  autoFocus,
  className,
}: {
  editor: TpslEditor;
  onCancel: () => void;
  formRef?: Ref<HTMLFormElement>;
  autoFocus?: boolean;
  className?: string;
}) {
  const { tpText, slText, tpProblem, slProblem, problem, canEdit, busy, sending } = editor;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void editor.save();
  };
  // A held Enter auto-repeats; only the first press submits.
  const noRepeat = (e: KeyboardEvent) => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <form ref={formRef} onSubmit={onSubmit} data-tpsl-editor className={cn("flex flex-wrap items-end gap-2", className)}>
      <label className="block min-w-0 flex-[1_1_110px]">
        <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">Take Profit</span>
        <input
          inputMode="decimal"
          value={tpText}
          placeholder="—"
          autoFocus={autoFocus}
          aria-invalid={!!tpProblem || undefined}
          onChange={(e) => editor.setTpText(digitsAndPoint(e.target.value))}
          onKeyDown={noRepeat}
          data-tpsl-tp
          className={cn(COLUMN_INPUT, "h-8", tpProblem && "border-[#fb7185]/70 focus:border-[#fb7185]")}
        />
      </label>
      <label className="block min-w-0 flex-[1_1_110px]">
        <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">Stop Loss</span>
        <input
          inputMode="decimal"
          value={slText}
          placeholder="—"
          aria-invalid={!!slProblem || undefined}
          onChange={(e) => editor.setSlText(digitsAndPoint(e.target.value))}
          onKeyDown={noRepeat}
          data-tpsl-sl
          className={cn(COLUMN_INPUT, "h-8", slProblem && "border-[#fb7185]/70 focus:border-[#fb7185]")}
        />
      </label>
      <div className="flex shrink-0 gap-2">
        <button
          type="submit"
          disabled={!canEdit || busy || !!problem}
          // Only single, separate presses count: `detail` > 1 is the tail
          // of a double click (a keyboard press reports 0).
          onClick={(e) => {
            if (e.detail > 1) e.preventDefault();
          }}
          data-tpsl-save
          className={cn(
            "h-8 w-[64px] rounded-lg border text-[11px] font-bold transition",
            FOCUS_RING,
            !canEdit || busy || problem
              ? "border-[#232723] bg-[#1e221e] text-[#8b938b]"
              : "border-[#4ade80]/60 bg-[#4ade80]/10 text-[#4ade80] hover:border-[#4ade80]"
          )}
        >
          {sending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={onCancel}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onCancel();
            }
          }}
          className={cn("h-8 w-[64px] rounded-lg text-[11px] font-bold", FOCUS_RING, COLUMN_BUTTON)}
        >
          Cancel
        </button>
      </div>
      {problem && (
        <p role="alert" className="w-full text-[11px] font-semibold text-[#fb7185]">
          {problem}
        </p>
      )}
    </form>
  );
}

/** The outcome of the last Save. */
export function TpslResultLine({ result, className }: { result: TpslResult | null; className?: string }) {
  if (!result) return null;
  return (
    <p
      role={result.ok ? "status" : "alert"}
      data-tpsl-result
      className={cn("text-[11px] font-semibold", result.ok ? "text-[#4ade80]" : "text-[#fb7185]", className)}
    >
      {result.text}
    </p>
  );
}
