"use client";

// The one consent, as drawn: "What you are agreeing to", two required boxes
// (the trading authorization and the Terms of Service), the Privacy Policy,
// and Agree, which stays grey until both of those are ticked (a third,
// optional row came later: below). The design's line "After this, nothing asks
// you to sign to start trading." is left out: Privy's confirmation windows still
// stood then (founder, 2026-12-20). They are gone since 2026-12-29; the line is
// theirs to bring back. The rest of the copy is the design's.
//
// Two uses:
//   · "overlay", over the front screen: the dim and Escape close it and keep
//     the ticks; Agree carries on with the button that opened it.
//   · "gate", the one-time page for accounts that predate it: it can't be
//     dismissed.
// Its links open in a new tab, so a half-finished sign-in is not lost.
//
// A third row, optional and unticked by default (founder, 2026-12-21 and
// 2026-12-22): Robinhood equities, the link to the member's own Robinhood
// account for stock trading. The box is the consent, as the first row's is:
// its tick is kept with the other two and recorded with the agreement
// (consentCookie.ts, src/lib/equities/robinhoodLink.ts). Nothing else
// happens here: no redirect, no second window, no error. Agree never waits
// for it, and left unticked the link is made later from Settings. Its
// sentence is this build's, not the design board's. It is drawn only while the
// link is switched on (src/lib/equities/linkSwitch.ts): off since 2027-01-01,
// and the sheet is the two rows it was drawn with.

import { useEffect, useId, useRef, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { EQUITIES_LINK_NAME } from "@/lib/equities/robinhoodLink";
import { PRIMARY_CLASS, PRIMARY_DISABLED_CLASS } from "./tokens";
import { CheckGlyph } from "./icons";
import s from "./consent.module.css";

export interface ConsentTicks {
  trading: boolean;
  terms: boolean;
  /** The optional third row: Robinhood equities. Agree never waits for it. */
  equities: boolean;
}

interface ConsentSheetProps {
  open: boolean;
  mode: "overlay" | "gate";
  ticks: ConsentTicks;
  onTicksChange: (ticks: ConsentTicks) => void;
  onAgree: () => void;
  /** Overlay only: the dim, Escape or the browser closed it. */
  onClose?: () => void;
  /** Agree was pressed and its work is running. */
  busy?: boolean;
  /** What Agree reads while busy (for example "Opening Apple…"). */
  busyLabel?: string;
  /** What went wrong after Agree. */
  error?: string | null;
  /** Under Agree (the gate's "Use a different account"). */
  footer?: ReactNode;
}

const LINK_CLASS =
  "rounded-[2px] text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

function NewTabLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} target="_blank" rel="noopener" className={LINK_CLASS}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </Link>
  );
}

function ConsentRow({
  id,
  title,
  checked,
  disabled,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      {/* A 44px target whose visible 22px box sits flush with the row. */}
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        disabled={disabled}
        onClick={onToggle}
        className="-mb-2.5 -ml-[11px] -mr-1.5 -mt-2.5 flex h-11 w-11 flex-none items-start justify-start rounded-[10px] pl-[11px] pt-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-default"
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex h-[22px] w-[22px] items-center justify-center rounded-[6px] border-[1.5px]",
            checked ? "border-[#4ade80] bg-[#4ade80]" : "border-[#6b6b6b] bg-transparent"
          )}
        >
          {checked && <CheckGlyph />}
        </span>
      </button>
      <div className="flex min-w-0 flex-col gap-1">
        {/* The title toggles too, like a label; the box is the control. */}
        <span
          id={`${id}-title`}
          onClick={disabled ? undefined : onToggle}
          className="cursor-pointer select-none text-[16px] font-semibold leading-[1.2]"
        >
          {title}
        </span>
        <span id={`${id}-body`} className="text-[14px] font-normal leading-5 text-[#a1a1aa]">
          {children}
        </span>
      </div>
    </div>
  );
}

export function ConsentSheet({
  open,
  mode,
  ticks,
  onTicksChange,
  onAgree,
  onClose,
  busy = false,
  busyLabel,
  error = null,
  footer,
}: ConsentSheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const rowsId = useId();
  // Agree waits for the two required boxes only; the third row is optional.
  const both = ticks.trading && ticks.terms;
  // A click on the dim counts only if the press also started there (a drag
  // out of the sheet must not close it).
  const pressOnDim = useRef(false);

  // The latest props, for the native close listener below.
  const latest = useRef({ open, mode, onClose });
  useEffect(() => {
    latest.current = { open, mode, onClose };
  });

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      try {
        d.showModal();
      } catch {
        // Not modal-capable here: show it in place.
        d.setAttribute("open", "");
      }
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  // The browser can close the dialog by itself (a repeated Escape, Android's
  // back gesture). The overlay reports it; the gate opens again.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onNativeClose = () => {
      const { open: wanted, mode: m, onClose: close } = latest.current;
      if (!wanted) return; // closed on purpose
      if (m === "gate") {
        try {
          d.showModal();
        } catch {
          d.setAttribute("open", "");
        }
      } else {
        close?.();
      }
    };
    d.addEventListener("close", onNativeClose);
    return () => d.removeEventListener("close", onNativeClose);
  }, []);

  const dismissible = mode === "overlay" && !busy;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={s.dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose?.();
      }}
      onPointerDown={(e) => {
        pressOnDim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressOnDim.current && dismissible) onClose?.();
      }}
    >
      <div className={s.inner}>
        <span aria-hidden="true" className={s.handle} />
        <h2 id={titleId} className="text-[26px] font-bold leading-[1.15] tracking-[-0.02em]">
          What you are agreeing to
        </h2>
        <div className="flex flex-col gap-5">
          <ConsentRow
            id={`${rowsId}-trading`}
            title="Trading authorization"
            checked={ticks.trading}
            disabled={busy}
            onToggle={() => onTicksChange({ ...ticks, trading: !ticks.trading })}
          >
            I authorize Sigma’s automated trading agent to carry out my trades on the{" "}
            <NewTabLink href="/venues">supported venues</NewTabLink>, without asking me to sign each
            one.
          </ConsentRow>
          <ConsentRow
            id={`${rowsId}-terms`}
            title="Terms of Service"
            checked={ticks.terms}
            disabled={busy}
            onToggle={() => onTicksChange({ ...ticks, terms: !ticks.terms })}
          >
            I agree to the <NewTabLink href="/terms">Terms of Service</NewTabLink>.
          </ConsentRow>
          {equitiesLinkOn() ? (
            <ConsentRow
              id={`${rowsId}-equities`}
              title={EQUITIES_LINK_NAME}
              checked={ticks.equities}
              disabled={busy}
              onToggle={() => onTicksChange({ ...ticks, equities: !ticks.equities })}
            >
              I authorize Sigma to connect to my Robinhood account, read all my Robinhood accounts
              and trade stocks in a separate agentic trading account there.
            </ConsentRow>
          ) : null}
        </div>
        <div className="flex text-[14px] font-semibold">
          <Link
            href="/privacy"
            target="_blank"
            rel="noopener"
            className={cn("-my-3 inline-flex min-h-[44px] items-center", LINK_CLASS, "underline-offset-auto")}
          >
            Privacy Policy
            <span className="sr-only"> (opens in a new tab)</span>
          </Link>
        </div>
        {error && (
          <p role="alert" className="text-[14px] font-normal leading-5 text-[#fca5a5]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={onAgree}
          disabled={!both || busy}
          aria-disabled={!both ? true : undefined}
          className={cn(both ? PRIMARY_CLASS : PRIMARY_DISABLED_CLASS, "mt-1")}
        >
          {busy && busyLabel ? busyLabel : "Agree"}
        </button>
        {footer}
      </div>
    </dialog>
  );
}
