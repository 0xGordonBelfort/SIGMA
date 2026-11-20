"use client";
// Variants 2–5 of the pre-trade card. Each draws the same CheckResult; none
// computes anything. Variant 1 is the original card in ../PreTradeCheck.tsx.
import { useState } from "react";
import { cn } from "../../host";
import { MICRO } from "../../tokens";
import type { CheckResult } from "../riskCheck";
import {
  CardFooter,
  CheckIcon,
  ConfidenceTip,
  RatioFigure,
  Ring,
  itemColor,
  statusWord,
  verdictColor,
} from "./parts";

interface VariantProps {
  result: CheckResult;
  compact: boolean;
  className?: string;
}

function Badge({ result }: { result: CheckResult }) {
  const pass = result.verdict === "PASS";
  return (
    <span
      className={cn(
        "rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider",
        pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
      )}
    >
      {result.verdict}
    </span>
  );
}

/** 2 · Dial — the wheel is the hero, centred; checks are a two-column tile grid. */
export function DialVariant({ result, compact, className }: VariantProps) {
  const size = compact ? 76 : 96;
  return (
    <div className={className}>
      <span className={MICRO}>Pre-trade check</span>
      <div className="mt-2 flex flex-col items-center text-center">
        <ConfidenceTip
          result={result}
          className="rounded-full"
          tipClassName="left-1/2 -translate-x-1/2"
        >
          <Ring
            result={result}
            size={size}
            stroke={compact ? 6 : 7}
            textClassName={compact ? "text-[17px]" : "text-[22px]"}
          />
        </ConfidenceTip>
        <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
          Checks passed, weighted
        </p>
        <div className="mt-2">
          <Badge result={result} />
        </div>
        <p className={cn("mt-1.5 font-semibold text-white", compact ? "text-[11.5px]" : "text-[12.5px]")}>
          {result.reason}
        </p>
        <RatioFigure result={result} className="mt-1.5" />
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-1.5">
        {result.items.map((i) => {
          const failed = i.pass === false;
          return (
            <li
              key={i.key}
              title={`${statusWord(i)} — ${i.detail}`}
              className={cn(
                "rounded-lg bg-[#1e221e]/70 px-2 py-1.5",
                failed && !compact && "col-span-2"
              )}
            >
              <span className="flex items-center gap-1.5">
                <CheckIcon pass={i.pass} size={14} />
                <span className="min-w-0 truncate text-[11px] font-bold text-white">{i.label}</span>
              </span>
              {failed && !compact && (
                <span className="mt-0.5 block text-[11px] text-[#8b938b]">{i.detail}</span>
              )}
            </li>
          );
        })}
      </ul>
      <CardFooter />
    </div>
  );
}

/** 3 · Ledger — dense. A bar split by weight, and a score table. */
export function LedgerVariant({ result, compact, className }: VariantProps) {
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <span className={MICRO}>Pre-trade check</span>
        <Badge result={result} />
      </div>
      <div className="mt-2 flex items-end justify-between gap-3">
        <span className="flex items-baseline gap-1.5">
          <ConfidenceTip result={result} className="rounded">
            <span className="text-[22px] font-extrabold leading-none tabular-nums text-white">
              {result.confidence}%
            </span>
          </ConfidenceTip>
          <span className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
            Checks passed, weighted
          </span>
        </span>
        <RatioFigure result={result} className="shrink-0" />
      </div>
      {/* One segment per check, as wide as its weight. */}
      <div className="mt-2 flex h-2 gap-0.5" aria-hidden>
        {result.items.map((i) => (
          <span
            key={i.key}
            title={`${i.label}: ${statusWord(i)}`}
            className="rounded-[2px]"
            style={{
              flexGrow: i.weight,
              flexBasis: 0,
              background: i.pass == null ? "#232723" : itemColor(i.pass),
              opacity: i.pass === true && result.verdict !== "PASS" ? 0.45 : 1,
            }}
          />
        ))}
      </div>
      <p className={cn("mt-2 font-semibold text-white", compact ? "text-[11.5px]" : "text-[12px]")}>
        {result.reason}
      </p>
      <ul className="mt-2 border-t border-[#232723]">
        {result.items.map((i) => (
          <li
            key={i.key}
            title={i.detail}
            className="flex items-center gap-2 border-b border-[#232723] py-1"
          >
            <CheckIcon pass={i.pass} size={13} />
            <span className="min-w-0 flex-1 truncate text-[11.5px]">
              <span className="font-bold text-white">{i.label}</span>
              {!compact && <span className="text-[#8b938b]"> · {i.detail}</span>}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-[#8b938b]">
              {i.pass ? i.weight : 0}/{i.weight}
            </span>
          </li>
        ))}
      </ul>
      <CardFooter />
    </div>
  );
}

/** 4 · Banner — the verdict is a colour band; what failed comes first. */
export function BannerVariant({ result, compact, className }: VariantProps) {
  const pass = result.verdict === "PASS";
  const failed = result.items.filter((i) => i.pass === false);
  const unchecked = result.items.filter((i) => i.pass == null);
  const passed = result.items.filter((i) => i.pass === true);
  return (
    <div className={className}>
      <div
        className={cn(
          "flex items-center gap-3 rounded-lg border p-3",
          pass
            ? "border-[#4ade80]/30 bg-[#4ade80]/[0.10]"
            : "border-[#fb7185]/30 bg-[#fb7185]/[0.10]"
        )}
      >
        <div className="min-w-0 flex-1">
          <span className={MICRO}>Pre-trade check</span>
          <p
            className={cn("font-extrabold uppercase leading-tight tracking-wide", compact ? "text-[17px]" : "text-[20px]")}
            style={{ color: verdictColor(result) }}
          >
            {result.verdict}
          </p>
          <p className={cn("mt-0.5 font-semibold text-white", compact ? "text-[11.5px]" : "text-[12.5px]")}>
            {result.reason}
          </p>
        </div>
        <ConfidenceTip result={result} className="rounded-full" tipClassName="right-0">
          <Ring result={result} size={compact ? 46 : 54} />
        </ConfidenceTip>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
          Checks passed, weighted
        </span>
        <RatioFigure result={result} />
      </div>
      {failed.length > 0 && (
        <>
          <p className={cn(MICRO, "mt-3 text-[#fb7185]")}>Failed · {failed.length}</p>
          <ul className="mt-1 space-y-1.5">
            {failed.map((i) => (
              <li key={i.key} className="border-l-2 border-[#fb7185] pl-2">
                <span className="block text-[12px] font-bold text-white">{i.label}</span>
                <span className="block text-[11px] text-[#8b938b]">{i.detail}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {unchecked.length > 0 && (
        <>
          <p className={cn(MICRO, "mt-3")}>Not checked · {unchecked.length}</p>
          <ul className="mt-1 space-y-1">
            {unchecked.map((i) => (
              <li key={i.key} title={i.detail} className="text-[11.5px] text-[#8b938b]">
                <span className="font-bold text-[#c9d1c9]">{i.label}</span>
                {!compact && <> · {i.detail}</>}
              </li>
            ))}
          </ul>
        </>
      )}
      {passed.length > 0 && (
        <>
          <p className={cn(MICRO, "mt-3")}>Passed · {passed.length}</p>
          <ul className="mt-1 flex flex-wrap gap-1">
            {passed.map((i) => (
              <li
                key={i.key}
                title={i.detail}
                className="flex items-center gap-1 rounded-md bg-[#1e221e] px-1.5 py-0.5 text-[11px] font-semibold text-[#c9d1c9]"
              >
                <CheckIcon pass size={12} />
                {i.label}
              </li>
            ))}
          </ul>
        </>
      )}
      <CardFooter />
    </div>
  );
}

/** 5 · Quiet — one line and a thin bar; the list opens on demand. */
export function QuietVariant({ result, compact, className }: VariantProps) {
  const [open, setOpen] = useState(false);
  const failed = result.items.filter((i) => i.pass === false);
  const shown = open ? result.items : failed;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex items-baseline gap-1.5">
          <span
            className="h-1.5 w-1.5 shrink-0 translate-y-[-1px] rounded-full"
            style={{ background: verdictColor(result) }}
          />
          <span className="text-[12px] font-extrabold uppercase tracking-wide" style={{ color: verdictColor(result) }}>
            {result.verdict}
          </span>
          <span className="text-[10px] text-[#646c64]">Pre-trade check</span>
        </span>
        <ConfidenceTip result={result} className="rounded" tipClassName="right-0">
          <span className="text-[12px] font-bold tabular-nums text-white underline decoration-[#646c64] decoration-dotted underline-offset-2">
            {result.confidence}%
          </span>
        </ConfidenceTip>
      </div>
      <div className="mt-1.5 h-[3px] rounded-full bg-[#232723]" aria-hidden>
        <div
          className="h-full rounded-full transition-[width] duration-300 ease-out"
          style={{ width: `${result.confidence}%`, background: verdictColor(result) }}
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
          Checks passed, weighted
        </span>
        <RatioFigure result={result} />
      </div>
      <p className={cn("mt-1.5 text-[#c9d1c9]", compact ? "text-[11.5px]" : "text-[12px]")}>{result.reason}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        {/* Seven marks, one per check, in order. */}
        <span className="flex gap-1" aria-hidden>
          {result.items.map((i) => (
            <span
              key={i.key}
              title={`${i.label}: ${statusWord(i)}`}
              className="h-1.5 w-3.5 rounded-full"
              style={{ background: i.pass == null ? "#232723" : itemColor(i.pass) }}
            />
          ))}
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="text-[11px] font-bold text-[#8b938b] hover:text-white"
        >
          {open ? "Hide checks" : `All ${result.items.length} checks`}
        </button>
      </div>
      {shown.length > 0 && (
        <ul className="mt-2 space-y-1">
          {shown.map((i) => (
            <li key={i.key} className="flex items-start gap-2 text-[11.5px]">
              <span
                className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: i.pass == null ? "#646c64" : itemColor(i.pass) }}
              />
              <span className="min-w-0">
                <span className="font-bold text-white">{i.label}</span>
                <span className="text-[#8b938b]"> · {i.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <CardFooter />
    </div>
  );
}
