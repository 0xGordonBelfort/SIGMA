"use client";

// The resolution panel — what the market page shows about how a market
// settles, and the one place a challenge can be filed.
//
// Three things, in the order a reader needs them:
//   1. WHO DECIDES. A feed, a bonded creator, or moderation-plus-challenge.
//      Shown before any outcome, so "who called this" is never a mystery.
//   2. THE CALL AND ITS EVIDENCE. The proposed outcome with the source it
//      came from, so a reader can check it rather than take it on trust.
//   3. THE WINDOW, counting down, and the Challenge action while it is open.
//
// Binary stays binary: a challenge picks the OTHER side or argues void. There
// is no third outcome anywhere in this component.
//
// Every figure is dollars. The bond is priced server-side and arrives as USD;
// when it cannot be priced it arrives null and the Challenge button is
// disabled with the reason shown — never enabled next to a missing number.

import { useCallback, useEffect, useRef, useState } from "react";
import { Gavel, ShieldCheck, Cpu, Scale, AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { AUTOMATED_STALL_MS } from "@/lib/predictions/oracle/policy";

type ResolutionPayload = {
  /** A thesis market: no settlement at all (founder 2026-10-24). */
  thesis?: boolean;
  /** Proposals open at this instant (the routes answer TOO_EARLY before). */
  resolvesAt?: string;
  viewerIsAdmin?: boolean;
  /** Settles on chain: the AUTOMATED stall void is never offered. */
  onChain?: boolean;
  viewerIsCreator?: boolean;
  oracleSource: "AUTOMATED" | "DISPUTE_ONLY" | "BONDED_CREATOR";
  resolutionState: "UNRESOLVED" | "PROPOSED" | "DISPUTED" | "ARBITRATION" | "FINAL";
  proposed: {
    side: "YES" | "NO" | null;
    isVoid: boolean;
    at: string;
    source: string | null;
    evidence: string | null;
    byAutomation: boolean;
  } | null;
  disputeWindow: { endsAt: string; seconds: number | null; msRemaining: number } | null;
  bond: { usd: number | null; bps: number; note: string };
  canChallenge: boolean;
  settlement: { payable: boolean; code?: string; message?: string };
  disputes: {
    id: string;
    status: "OPEN" | "UPHELD" | "REJECTED" | "WITHDRAWN";
    claims: "YES" | "NO" | "VOID" | null;
    reason: string;
    bondUsd: number | null;
    at: string;
    ruling: string | null;
    challenger: { username: string; avatarUrl: string | null };
  }[];
  potUsd: number | null;
};

const SOURCE_COPY: Record<
  ResolutionPayload["oracleSource"],
  { label: string; icon: typeof Cpu; blurb: string }
> = {
  AUTOMATED: {
    label: "Price feed",
    icon: Cpu,
    blurb:
      "This market settles from a price feed. Nobody names the winner by hand — not the creator, not moderation.",
  },
  BONDED_CREATOR: {
    label: "Creator, bonded",
    icon: ShieldCheck,
    blurb:
      "The creator proposes the outcome against a bond. If a challenge is upheld, that bond is slashed and pays the challenger.",
  },
  DISPUTE_ONLY: {
    label: "Proposed, then challengeable",
    icon: Scale,
    blurb:
      "This question can't be checked by a machine, so the outcome is proposed and then open to challenge before it settles.",
  },
};

function useCountdown(endsAt: string | null) {
  const [msLeft, setMsLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!endsAt) {
      setMsLeft(null);
      return;
    }
    const end = new Date(endsAt).getTime();
    // Mount-gated: the first value is computed in the effect, never during
    // render, so the server and client markup agree. (The house RelativeTime
    // bug came from module-scope clocks doing exactly the opposite.)
    const tick = () => setMsLeft(Math.max(0, end - Date.now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsAt]);
  return msLeft;
}

function fmtLeft(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

function usd(n: number | null): string {
  if (n === null) return "—";
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export function MarketResolutionPanel({
  slug,
  className,
}: {
  slug: string;
  className?: string;
}) {
  const [data, setData] = useState<ResolutionPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [claim, setClaim] = useState<"YES" | "NO" | "VOID">("VOID");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/prediction-markets/${slug}/resolution`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setData(null);
        return;
      }
      setData((await res.json()) as ResolutionPayload);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const msLeft = useCountdown(data?.disputeWindow?.endsAt ?? null);

  // ── RE-READ WHEN THE WINDOW ELAPSES ──
  //
  // The countdown reaching zero only changes what this component RENDERS; the
  // market is still PROPOSED server-side until the finalize cron moves it.
  // Without this the panel sat on an expired window showing neither a
  // countdown nor a settled outcome until the user reloaded the page. Re-reads
  // once on expiry, and again shortly after to catch the finalize.
  const expiredRef = useRef(false);
  useEffect(() => {
    if (msLeft === null || msLeft > 0) {
      // Re-arm for the next proposal (a market can be proposed again after an
      // upheld challenge), otherwise a second window would never refresh.
      if (msLeft !== null && msLeft > 0) expiredRef.current = false;
      return;
    }
    if (expiredRef.current) return;
    expiredRef.current = true;
    void load();
    const t = setTimeout(() => void load(), 15_000);
    return () => clearTimeout(t);
  }, [msLeft, load]);

  // Default the challenge to the OTHER side, which is what a challenger
  // almost always means. Void stays available for "this shouldn't have
  // resolved at all".
  useEffect(() => {
    if (!data?.proposed) return;
    setClaim(data.proposed.side === "YES" ? "NO" : data.proposed.side === "NO" ? "YES" : "VOID");
  }, [data?.proposed]);

  // ── Moderation / creator controls (propose, rule) ──
  const [proposeOpen, setProposeOpen] = useState(false);
  const [proposeClaim, setProposeClaim] = useState<"YES" | "NO" | "VOID">("YES");
  const [proposeSource, setProposeSource] = useState("");
  const [proposeEvidence, setProposeEvidence] = useState("");
  const [rulingNote, setRulingNote] = useState<Record<string, string>>({});
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const propose = useCallback(
    async (opts: { postBond: boolean }) => {
      if (actionBusy) return;
      setActionBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/prediction-markets/${slug}/resolution/propose`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            side: proposeClaim === "VOID" ? null : proposeClaim,
            isVoid: proposeClaim === "VOID",
            source: proposeSource.trim(),
            evidence: proposeEvidence.trim() || undefined,
            postBond: opts.postBond,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        if (!res.ok) throw new Error(body.message ?? body.error ?? "Proposal failed.");
        setProposeOpen(false);
        setProposeSource("");
        setProposeEvidence("");
        await load();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : "Proposal failed.");
      } finally {
        setActionBusy(false);
      }
    },
    [actionBusy, slug, proposeClaim, proposeSource, proposeEvidence, load]
  );

  const rule = useCallback(
    async (disputeId: string, ruling: "UPHELD" | "REJECTED") => {
      if (actionBusy) return;
      setActionBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/prediction-markets/${slug}/resolution/arbitrate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ disputeId, ruling, note: (rulingNote[disputeId] ?? "").trim() }),
        });
        const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        if (!res.ok) throw new Error(body.message ?? body.error ?? "Ruling failed.");
        setRulingNote((n) => ({ ...n, [disputeId]: "" }));
        await load();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : "Ruling failed.");
      } finally {
        setActionBusy(false);
      }
    },
    [actionBusy, slug, rulingNote, load]
  );

  const submit = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/prediction-markets/${slug}/resolution/challenge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claimsVoid: claim === "VOID",
          claimsSide: claim === "VOID" ? null : claim,
          reason,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) throw new Error(body.message ?? body.error ?? "Challenge failed.");
      setOpen(false);
      setReason("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Challenge failed.");
    } finally {
      setBusy(false);
    }
  }, [busy, slug, claim, reason, load]);

  if (loading) {
    return (
      <div className={cn("rounded-2xl border border-ink-700 bg-ink-800 p-4", className)}>
        <div className="h-4 w-32 animate-pulse rounded bg-ink-700" />
      </div>
    );
  }
  if (!data) return null;

  // A thesis market never settles — say so, rather than describing a
  // propose-then-challenge flow that every resolution route refuses.
  if (data.thesis) {
    return (
      <div className={cn("rounded-2xl border border-ink-700 bg-ink-800 px-4 py-3", className)}>
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink-900 text-ink-300">
            <Scale size={14} />
          </span>
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
              Resolution
            </div>
            <div className="text-[13.5px] font-bold text-white">No settlement</div>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
              This is a thesis market — a conviction bet on the token. Nobody proposes or settles an
              outcome; the odds are the position.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Fall back rather than index blindly: an oracle source this build does not
  // know about would otherwise make `copy` undefined and `copy.icon` throw,
  // white-screening the whole market page over a label. An unknown source is
  // still a market someone has money in.
  const copy = SOURCE_COPY[data.oracleSource] ?? SOURCE_COPY.DISPUTE_ONLY;
  const Icon = copy.icon;
  const windowOpen = data.resolutionState === "PROPOSED" && (msLeft ?? 0) > 0;
  const frozen = data.resolutionState === "DISPUTED" || data.resolutionState === "ARBITRATION";
  // Who may propose, mirroring canPropose (the route is the authority and
  // answers any refusal in words): moderation on DISPUTE_ONLY and
  // BONDED_CREATOR markets, the creator against a bond on BONDED_CREATOR,
  // and on AUTOMATED only moderation's stall VOID.
  const reachedResolution =
    !!data.resolvesAt && new Date(data.resolvesAt).getTime() <= Date.now();
  const isAdmin = data.viewerIsAdmin === true;
  const creatorProposes =
    data.oracleSource === "BONDED_CREATOR" && data.viewerIsCreator === true && !isAdmin;
  const voidOnly = data.oracleSource === "AUTOMATED";
  // The stall void opens only once the feed has failed for AUTOMATED_STALL_MS.
  const stalled =
    !!data.resolvesAt &&
    Date.now() - new Date(data.resolvesAt).getTime() >= AUTOMATED_STALL_MS;
  const mayPropose =
    data.resolutionState === "UNRESOLVED" &&
    reachedResolution &&
    (voidOnly ? isAdmin && stalled && data.onChain === false : isAdmin || creatorProposes);
  const proposeChoices = voidOnly ? (["VOID"] as const) : (["YES", "NO", "VOID"] as const);

  return (
    <div className={cn("rounded-2xl border border-ink-700 bg-ink-800 overflow-hidden", className)}>
      {/* ── 1. Who decides ── */}
      <div className="flex items-start gap-2.5 border-b border-ink-700/70 px-4 py-3">
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink-900 text-ink-300">
          <Icon size={14} />
        </span>
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
            Resolution source
          </div>
          <div className="text-[13.5px] font-bold text-white">{copy.label}</div>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-400">{copy.blurb}</p>
        </div>
      </div>

      {/* ── 2. The call, and what it rests on ── */}
      {data.proposed ? (
        <div className="border-b border-ink-700/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
              {data.resolutionState === "FINAL" ? "Settled" : "Proposed outcome"}
            </span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider",
                data.proposed.isVoid
                  ? "bg-ink-700 text-ink-300"
                  : data.proposed.side === "YES"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
              )}
            >
              {data.proposed.isVoid ? "Void" : data.proposed.side}
            </span>
            {data.proposed.byAutomation ? (
              <span className="text-[11px] text-ink-500">· by the feed</span>
            ) : null}
          </div>
          {data.proposed.source ? (
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-300">{data.proposed.source}</p>
          ) : null}
          {data.proposed.evidence ? (
            <p className="mt-0.5 font-mono text-[11px] leading-relaxed text-ink-500">
              {data.proposed.evidence}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* ── 3. The window ── */}
      {windowOpen ? (
        <div className="border-b border-ink-700/70 px-4 py-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
              Challenge window
            </span>
            <span className="text-[15px] font-bold tabular-nums text-amber-300">
              {msLeft === null ? "—" : fmtLeft(msLeft)}
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
            Payouts unlock when this closes without a challenge.
          </p>
        </div>
      ) : null}

      {frozen ? (
        <div className="flex items-start gap-2 border-b border-ink-700/70 bg-amber-500/[0.06] px-4 py-3">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" />
          <p className="text-[12px] leading-relaxed text-amber-200">
            {data.settlement.message ?? "Settlement is frozen while this is reviewed."}
          </p>
        </div>
      ) : null}

      {/* ── Propose (moderation / the bonded creator) ── */}
      {mayPropose ? (
        <div className="border-b border-ink-700/70 px-4 py-3">
          {!proposeOpen ? (
            <button
              type="button"
              onClick={() => {
                setProposeClaim(voidOnly ? "VOID" : "YES");
                setProposeOpen(true);
              }}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-ink-600 bg-ink-900 text-[12.5px] font-bold text-white transition hover:border-ink-500"
            >
              <Gavel size={13} />
              {voidOnly
                ? "Void this market (feed stalled)"
                : creatorProposes
                  ? `Propose the outcome · ${usd(data.bond.usd)} bond`
                  : "Propose the outcome"}
            </button>
          ) : (
            <div className="space-y-2.5">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
                {voidOnly ? "Void proposal" : "Proposed outcome"}
              </div>
              <div className={cn("grid gap-1.5", voidOnly ? "grid-cols-1" : "grid-cols-3")}>
                {proposeChoices.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setProposeClaim(k)}
                    className={cn(
                      "h-9 rounded-xl border text-[12px] font-extrabold uppercase tracking-wider transition",
                      proposeClaim === k
                        ? "border-ink-500 bg-ink-700 text-white"
                        : "border-ink-700 bg-ink-900 text-ink-400 hover:border-ink-600"
                    )}
                  >
                    {k}
                  </button>
                ))}
              </div>
              <input
                value={proposeSource}
                onChange={(e) => setProposeSource(e.target.value)}
                maxLength={300}
                placeholder="Source — where can anyone check this?"
                className="h-9 w-full rounded-xl border border-ink-700 bg-ink-900 px-3 text-[12.5px] text-white placeholder:text-ink-600 focus:border-ink-500 focus:outline-none"
              />
              <textarea
                value={proposeEvidence}
                onChange={(e) => setProposeEvidence(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="Evidence (optional) — a link, a reading, a quote."
                className="w-full resize-none rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-[12.5px] text-white placeholder:text-ink-600 focus:border-ink-500 focus:outline-none"
              />
              <p className="text-[11.5px] leading-relaxed text-ink-400">
                {creatorProposes
                  ? "Your bond is staked on this call. It comes back if the call stands, and is slashed if a challenge is upheld."
                  : "Published with its source. A challenge window opens before anything settles."}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setProposeOpen(false)}
                  className="h-9 flex-1 rounded-xl border border-ink-700 text-[12.5px] font-bold text-ink-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void propose({ postBond: creatorProposes })}
                  disabled={
                    actionBusy ||
                    proposeSource.trim().length < 3 ||
                    (creatorProposes && data.bond.usd === null)
                  }
                  className="inline-flex h-9 flex-[2] items-center justify-center gap-1.5 rounded-xl bg-amber-500 text-[12.5px] font-extrabold text-black transition disabled:opacity-50"
                >
                  {actionBusy ? <Loader2 size={13} className="animate-spin" /> : <Gavel size={13} />}
                  {creatorProposes ? `Propose · post ${usd(data.bond.usd)} bond` : "Propose"}
                </button>
              </div>
            </div>
          )}
          {actionError && !data.disputes.some((d) => d.status === "OPEN") ? (
            <p className="mt-2 text-[12px] text-red-300">{actionError}</p>
          ) : null}
        </div>
      ) : null}

      {/* ── Challenge ── */}
      {windowOpen ? (
        <div className="px-4 py-3">
          {!open ? (
            <button
              type="button"
              onClick={() => setOpen(true)}
              disabled={!data.canChallenge}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-ink-600 bg-ink-900 text-[12.5px] font-bold text-white transition hover:border-ink-500 disabled:opacity-50"
            >
              <Gavel size={13} />
              Challenge this outcome · {usd(data.bond.usd)} bond
            </button>
          ) : (
            <div className="space-y-2.5">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
                What should the outcome be?
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(["YES", "NO", "VOID"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setClaim(k)}
                    className={cn(
                      "h-9 rounded-xl border text-[12px] font-extrabold uppercase tracking-wider transition",
                      claim === k
                        ? "border-ink-500 bg-ink-700 text-white"
                        : "border-ink-700 bg-ink-900 text-ink-400 hover:border-ink-600"
                    )}
                  >
                    {k}
                  </button>
                ))}
              </div>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="Why is the proposed outcome wrong? Point at the source."
                className="w-full resize-none rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-[12.5px] text-white placeholder:text-ink-600 focus:border-ink-500 focus:outline-none"
              />
              <p className="text-[11.5px] leading-relaxed text-ink-400">
                {data.bond.note}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="h-9 flex-1 rounded-xl border border-ink-700 text-[12.5px] font-bold text-ink-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={submit}
                  disabled={busy || reason.trim().length < 10 || data.bond.usd === null}
                  className="inline-flex h-9 flex-[2] items-center justify-center gap-1.5 rounded-xl bg-amber-500 text-[12.5px] font-extrabold text-black transition disabled:opacity-50"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Gavel size={13} />}
                  Post {usd(data.bond.usd)} bond
                </button>
              </div>
              {error ? <p className="text-[12px] text-red-300">{error}</p> : null}
            </div>
          )}
        </div>
      ) : null}

      {/* ── History ── */}
      {data.disputes.length > 0 ? (
        <div className="border-t border-ink-700/70 px-4 py-3 space-y-2.5">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
            Challenges
          </div>
          {data.disputes.map((d) => (
            <div key={d.id} className="rounded-xl border border-ink-700 bg-ink-900 px-3 py-2">
              <div className="flex items-center gap-2 text-[11.5px]">
                <span className="font-bold text-white">@{d.challenger.username}</span>
                <span className="text-ink-500">says</span>
                <span className="font-extrabold uppercase tracking-wider text-ink-200">
                  {d.claims}
                </span>
                <span
                  className={cn(
                    "ml-auto rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider",
                    d.status === "OPEN"
                      ? "bg-amber-500/20 text-amber-300"
                      : d.status === "UPHELD"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-ink-700 text-ink-400"
                  )}
                >
                  {d.status}
                </span>
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-300">{d.reason}</p>
              <p className="mt-1 text-[11px] text-ink-500">Bond {usd(d.bondUsd)}</p>
              {d.ruling ? (
                <p className="mt-1.5 border-t border-ink-700/70 pt-1.5 text-[11.5px] leading-relaxed text-ink-400">
                  <span className="font-bold text-ink-300">Ruling:</span> {d.ruling}
                </p>
              ) : null}
              {/* Moderation rules on an OPEN challenge — the only way a
                  disputed market leaves DISPUTE_OPEN and settles. */}
              {isAdmin && d.status === "OPEN" ? (
                <div className="mt-2 space-y-1.5 border-t border-ink-700/70 pt-2">
                  <textarea
                    value={rulingNote[d.id] ?? ""}
                    onChange={(e) => setRulingNote((n) => ({ ...n, [d.id]: e.target.value }))}
                    rows={2}
                    maxLength={2000}
                    placeholder="Ruling note — published on the market (10+ characters)."
                    className="w-full resize-none rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-1.5 text-[12px] text-white placeholder:text-ink-600 focus:border-ink-500 focus:outline-none"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["UPHELD", "REJECTED"] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => void rule(d.id, r)}
                        disabled={actionBusy || (rulingNote[d.id] ?? "").trim().length < 10}
                        className={cn(
                          "h-8 rounded-lg text-[11px] font-extrabold uppercase tracking-wider transition disabled:opacity-50",
                          r === "UPHELD"
                            ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                            : "bg-ink-700 text-ink-200 hover:bg-ink-600"
                        )}
                      >
                        {r === "UPHELD" ? `Uphold · ${d.claims}` : "Reject"}
                      </button>
                    ))}
                  </div>
                  {actionError ? <p className="text-[12px] text-red-300">{actionError}</p> : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
