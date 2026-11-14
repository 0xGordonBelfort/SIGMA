"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { useRouter } from "next/navigation";
import {
  Loader2,
  Trash2,
  ExternalLink,
  AlertCircle,
  CreditCard,
  Wallet,
  Check,
  X,
  Tag,
  UserPlus,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { BadgeIcon } from "@/components/org/BadgeIcon";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { readWindowSigner } from "@/lib/solana/useSigma";

interface OrgSummary {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  badgeUrl: string | null;
  status: string;
  currentPeriodEnd: string | null;
  /** True when the org bills through Stripe (auto-renews). USDC orgs
   *  (false) renew manually — the billing card below turns into a
   *  "Renew" surface near/past the period end. */
  hasStripe: boolean;
}

/** Billing readout returned by the member-add API — authoritative
 *  next-renewal quote so seat adds are never a billing surprise. */
interface SeatBilling {
  seats: number;
  monthlyUsd: number;
  method: "stripe" | "usdc";
  billsAtNextRenewal: boolean;
  /** Org not paid yet — the seat bills with the first payment. */
  pendingActivation?: boolean;
  /** Stripe refused the quantity change — the seat is NOT billed yet. */
  stripeSyncFailed?: boolean;
}

interface MemberRow {
  id: string;
  addedAt: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

const SEAT_PRICE = 9;
const BASE_PRICE = 99;

export function OrgDashboard({
  org,
  initialMembers,
}: {
  org: OrgSummary;
  initialMembers: MemberRow[];
}) {
  const router = useRouter();
  const [members, setMembers] = useState(initialMembers);
  const [handle, setHandle] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Post-add billing readout ("bills at next renewal: $X/mo").
  const [billingNote, setBillingNote] = useState<string | null>(null);
  // Checkout state
  const [usdcBusy, setUsdcBusy] = useState(false);
  // Signature of a broadcast USDC transfer whose confirm hasn't landed —
  // the USDC button then only re-runs the confirm, never re-signs.
  const [pendingUsdcSig, setPendingUsdcSig] = useState<string | null>(null);
  const wallet = useSigmaWallet();
  const [stripeBusy, setStripeBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // Discount code state — applied at checkout. Validating returns the
  // resolved % off; redemption only counts when checkout completes.
  const [codeInput, setCodeInput] = useState("");
  const [appliedCode, setAppliedCode] = useState<{
    code: string;
    percentOff: number;
    // A FIXED code carries percentOff 0, so rendering "{percentOff}% off" and
    // running the percent maths would show "0% off" at the full price while
    // the server correctly charged the discounted amount. Carry the kind and
    // the cents so this screen states the same number the customer is billed.
    kind: "PERCENT" | "FIXED";
    amountOffCents: number | null;
  } | null>(null);
  const [whitelisted, setWhitelisted] = useState(false);
  const [validatingCode, setValidatingCode] = useState(false);
  // Purchase-time referral — per-purchase attribution, distinct from the
  // discount code (never changes the price; credits the referrer).
  // Always editable; prefilled with the signup referrer as convenience.
  const [refInput, setRefInput] = useState("");
  const [refState, setRefState] = useState<
    "idle" | "checking" | "valid" | "invalid" | "self"
  >("idle");
  const [refWho, setRefWho] = useState<string | null>(null);
  const [refPrefilled, setRefPrefilled] = useState(false);

  // Prefill priority: (1) a referral the owner typed into the
  // BadgesModal's Gold card — it can't ride the /orgs/new navigation,
  // so the modal hands it off via sessionStorage and THIS consumes it
  // (once, then clears; the debounced validator below re-checks it);
  // (2) the signup referrer as the editable default. Neither ever
  // clobbers something already typed here.
  useEffect(() => {
    try {
      const handoff = sessionStorage.getItem("sigma:org-referral");
      if (handoff && handoff.trim()) {
        sessionStorage.removeItem("sigma:org-referral");
        setRefInput((v) => (v.trim() ? v : handoff.trim()));
        return; // hand-off wins — skip the signup-default fetch
      }
    } catch {
      /* storage blocked — fall through to the signup default */
    }
    let cancelled = false;
    fetch("/api/referrals/validate")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { default?: { username?: string } | null } | null) => {
        if (cancelled || !data?.default?.username) return;
        setRefInput((v) => {
          if (v.trim()) return v;
          setRefState("valid");
          setRefWho(data.default!.username!);
          setRefPrefilled(true);
          return `@${data.default!.username}`;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced live validation of a hand-typed referral.
  useEffect(() => {
    const value = refInput.trim();
    if (!value) {
      setRefState("idle");
      setRefWho(null);
      return;
    }
    if (refPrefilled) return; // prefill arrives pre-validated
    setRefState("checking");
    const t = setTimeout(() => {
      fetch(`/api/referrals/validate?ref=${encodeURIComponent(value)}`)
        .then(async (r) => {
          if (r.ok) {
            const data = (await r.json()) as {
              referrer?: { username?: string } | null;
            };
            if (data.referrer?.username) {
              setRefState("valid");
              setRefWho(data.referrer.username);
              return;
            }
          }
          setRefState(r.status === 400 ? "self" : "invalid");
          setRefWho(null);
        })
        .catch(() => setRefState("idle"));
    }, 450);
    return () => clearTimeout(t);
  }, [refInput, refPrefilled]);

  // Cancel a pending org — wipes the row server-side and returns to the
  // organizations list. Disabled once the org is ACTIVE (paying).
  async function cancelOrg() {
    if (
      !confirm(
        `Cancel ${org.name}? The organization and any team members you've added will be deleted. This can't be undone.`
      )
    ) {
      return;
    }
    setCancelling(true);
    try {
      const res = await fetch(`/api/orgs/${org.slug}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(humanizeCodeError(data.error ?? `HTTP ${res.status}`));
      }
      router.replace("/orgs");
    } catch (e) {
      setCheckoutError((e as Error).message);
      setCancelling(false);
    }
  }

  async function add() {
    setError(null);
    setBillingNote(null);
    if (!handle.trim()) return;
    setAdding(true);
    try {
      const res = await fetch(`/api/orgs/${org.slug}/members`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: handle.replace(/^@/, "") }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(humanizeCodeError(data.error ?? "Failed to add member"));
      }
      setMembers((m) => {
        if (m.some((x) => x.user.id === data.member.user.id)) return m;
        return [data.member, ...m];
      });
      setHandle("");
      // Authoritative next-bill readout from the server — USDC seats
      // bill at the NEXT renewal, Stripe seats prorate immediately.
      const billing = data.billing as SeatBilling | undefined;
      if (billing) {
        const seatsLabel = `${billing.seats} seat${billing.seats === 1 ? "" : "s"}`;
        if (billing.stripeSyncFailed) {
          setError(
            "Member added, but we couldn't update your card's seat count just now — the seat isn't billed yet. It will sync on your next team change."
          );
        } else {
          setBillingNote(
            billing.pendingActivation
              ? `Seat added — bills with your first payment: $${billing.monthlyUsd}/mo (${seatsLabel}).`
              : billing.billsAtNextRenewal
                ? `Seat added — bills at your next renewal: $${billing.monthlyUsd}/mo (${seatsLabel}).`
                : `Seat added — prorated on your card now; new total $${billing.monthlyUsd}/mo (${seatsLabel}).`
          );
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function remove(memberId: string) {
    setError(null);
    setBillingNote(null);
    const before = members;
    setMembers((m) => m.filter((x) => x.id !== memberId));
    const res = await fetch(`/api/orgs/${org.slug}/members/${memberId}`, {
      method: "DELETE",
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      stripeSyncFailed?: boolean;
    };
    if (!res.ok) {
      setMembers(before);
      setError(humanizeCodeError(data.error ?? "Couldn't remove that member."));
      return;
    }
    if (data.stripeSyncFailed) {
      setError(
        "Member removed, but we couldn't update your card's seat count just now. It will sync on your next team change."
      );
    }
  }

  const monthlyGross = BASE_PRICE + members.length * SEAT_PRICE;

  // Billing-card moments — see the card's comment block below. Only
  // USDC orgs (no Stripe auto-renew) get the due-soon nudge; Stripe
  // orgs renew themselves.
  const RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
  const periodEnd = org.currentPeriodEnd ? new Date(org.currentPeriodEnd) : null;
  const renewalDueSoon =
    org.status === "ACTIVE" &&
    !org.hasStripe &&
    periodEnd !== null &&
    periodEnd.getTime() - Date.now() < RENEWAL_WINDOW_MS;
  const showBillingCard = org.status !== "ACTIVE" || renewalDueSoon;
  const periodEndLabel = periodEnd
    ? periodEnd.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "soon";
  const isRenewal = org.status === "PAST_DUE" || renewalDueSoon;
  // Whitelist trumps everything; otherwise apply the % off if a code is
  // applied. Rounded to cents-precision so the displayed total matches
  // what the API will charge.
  // Mirrors computeDiscountCents in @/lib/discounts — PERCENT takes a share of
  // the subtotal, FIXED takes a flat amount, and either way the discount is
  // clamped to the subtotal so a $150-off code on a $99 bill shows $0, never a
  // negative total. Kept as its own integer-cents function rather than
  // importing the lib because that module is Prisma-backed and this is a
  // client component; the arithmetic is deliberately identical.
  function discountedTotal(
    usd: number,
    applied: { kind: "PERCENT" | "FIXED"; percentOff: number; amountOffCents: number | null }
  ): number {
    const subtotalCents = Math.round(usd * 100);
    const offCents =
      applied.kind === "FIXED"
        ? Math.min(applied.amountOffCents ?? 0, subtotalCents)
        : Math.round((subtotalCents * applied.percentOff) / 100);
    return Math.max(0, subtotalCents - offCents) / 100;
  }
  /** "40% off" / "$25.00 off" — the same wording for both discount kinds. */
  function discountLabel(applied: {
    kind: "PERCENT" | "FIXED";
    percentOff: number;
    amountOffCents: number | null;
  }): string {
    return applied.kind === "FIXED"
      ? `$${((applied.amountOffCents ?? 0) / 100).toFixed(2)} off`
      : `${applied.percentOff}% off`;
  }
  const monthlyTotal = whitelisted
    ? 0
    : appliedCode
      ? discountedTotal(monthlyGross, appliedCode)
      : monthlyGross;

  async function applyCode() {
    setCheckoutError(null);
    if (!codeInput.trim()) return;
    setValidatingCode(true);
    try {
      const res = await fetch(
        `/api/orgs/${org.slug}/checkout/validate-code`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: codeInput.trim() }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(humanizeCodeError(data.error));
      }
      if (data.whitelisted) {
        setWhitelisted(true);
        setAppliedCode(null);
        setCodeInput("");
        return;
      }
      setAppliedCode({
        code: data.code,
        percentOff: data.percentOff,
        // validate-code returns these alongside percentOff; default to PERCENT
        // so an older server response still resolves to the previous behaviour.
        kind: data.kind === "FIXED" ? "FIXED" : "PERCENT",
        amountOffCents:
          typeof data.amountOffCents === "number" ? data.amountOffCents : null,
      });
    } catch (e) {
      setCheckoutError((e as Error).message);
    } finally {
      setValidatingCode(false);
    }
  }

  function clearCode() {
    setAppliedCode(null);
    setCodeInput("");
    setCheckoutError(null);
  }

  // Stripe Card path — JSON POST that may carry the applied discount code.
  // The server returns either { activated: true } for whitelist
  // activation or { checkoutUrl } for a paid path.
  async function payWithCard() {
    setCheckoutError(null);
    setStripeBusy(true);
    try {
      const res = await fetch(`/api/orgs/${org.slug}/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          discountCode: appliedCode?.code ?? null,
          referral: refInput.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(humanizeCodeError(data.error));
      }
      if (data.activated) {
        // Whitelist path — org is now ACTIVE; reload to render the
        // green "Subscription active" tile.
        window.location.reload();
        return;
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      }
    } catch (e) {
      setCheckoutError((e as Error).message);
    } finally {
      setStripeBusy(false);
    }
  }

  // POST-only confirm — shared by the first attempt and "Retry
  // verification". Never re-signs: the payment is claimed by signature.
  async function confirmUsdc(txHash: string) {
    const confirmRes = await fetch(`/api/orgs/${org.slug}/checkout/usdc`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      // The code determines the discounted amount the server verifies
      // on-chain — must match what was quoted at init. The referral rides
      // the confirm: attached at verify time.
      body: JSON.stringify({
        txHash,
        discountCode: appliedCode?.code ?? null,
        referral: refInput.trim() || null,
      }),
    });
    if (!confirmRes.ok) {
      const data = await confirmRes.json().catch(() => ({}));
      throw new Error(humanizeCodeError(data.error ?? "Confirmation failed"));
    }
    // Reload so the dashboard reflects the ACTIVE state.
    window.location.reload();
  }

  // USDC checkout — pays from the user's Sigma Wallet (the Privy embedded
  // wallet), the SAME signer BadgesModal uses. The server only accepts a
  // transfer signed by the account's REGISTERED wallet; the old browser-
  // extension path (window.phantom) signed with whatever Phantom held, so
  // the USDC landed in the treasury and the confirm answered 402 with no
  // recovery. Paying from the registered wallet makes the two agree.
  async function payWithUsdc() {
    setCheckoutError(null);
    // A broadcast whose confirm failed: re-run ONLY the confirm.
    if (pendingUsdcSig) {
      setUsdcBusy(true);
      try {
        await confirmUsdc(pendingUsdcSig);
      } catch (e) {
        setCheckoutError(
          `${(e as Error).message} The payment may still be settling — retry verification in a minute; it can never be charged twice.`
        );
      } finally {
        setUsdcBusy(false);
      }
      return;
    }
    setUsdcBusy(true);
    let sig: string | null = null;
    try {
      // 1. Ask the server where to send and how much. We forward the
      //    discount code so the server applies it to the atomic amount
      //    before returning the destination wallet.
      const initRes = await fetch(`/api/orgs/${org.slug}/checkout/usdc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          discountCode: appliedCode?.code ?? null,
        }),
      });
      const initData = await initRes.json();
      if (!initRes.ok) {
        throw new Error(humanizeCodeError(initData.error));
      }
      // Whitelist path returns immediately — org is already ACTIVE.
      if (initData.activated) {
        window.location.reload();
        return;
      }

      // 2. Sign from the Sigma Wallet (Privy holds the key; we never see it).
      const signer = readWindowSigner();
      if (!signer || !wallet.address) {
        throw new Error(
          "Your Sigma Wallet isn't ready to sign — sign in again, or pay with card instead."
        );
      }
      const amountUsd =
        typeof initData.amountUsd === "number" ? initData.amountUsd : 0;
      if (wallet.usdcBalance !== null && wallet.usdcBalance < amountUsd) {
        throw new Error(
          `Not enough USDC — $${amountUsd.toFixed(2)} needed in your Sigma Wallet.`
        );
      }
      const [
        { Connection, PublicKey, Transaction },
        {
          createAssociatedTokenAccountIdempotentInstruction,
          createTransferInstruction,
          getAssociatedTokenAddressSync,
        },
      ] = await Promise.all([
        import("@solana/web3.js"),
        import("@solana/spl-token"),
      ]);
      const sender = new PublicKey(signer.address);
      const recipient = new PublicKey(initData.destination);
      const mint = new PublicKey(initData.mint);
      const conn = new Connection(SOLANA_RPC_URL, "confirmed");
      const senderAta = getAssociatedTokenAddressSync(mint, sender);
      // allowOwnerOffCurve: the treasury may be a program account.
      const recipientAta = getAssociatedTokenAddressSync(mint, recipient, true);
      const tx = new Transaction();
      // Idempotent: a no-op when the treasury ATA already exists.
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(
          sender,
          recipientAta,
          recipient,
          mint
        ),
        createTransferInstruction(
          senderAta,
          recipientAta,
          sender,
          BigInt(Math.round(Number(initData.amountAtomic)))
        )
      );
      const blockhash = await conn.getLatestBlockhash("confirmed");
      tx.feePayer = sender;
      tx.recentBlockhash = blockhash.blockhash;
      const signed = await signer.signTransaction(tx);
      sig = await conn.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      const conf = await conn.confirmTransaction(
        {
          signature: sig,
          blockhash: blockhash.blockhash,
          lastValidBlockHeight: blockhash.lastValidBlockHeight,
        },
        "confirmed"
      );
      if (conf.value.err) {
        sig = null; // failed on-chain — nothing moved, a fresh try is safe
        throw new Error("The USDC transfer failed on-chain. Nothing was charged.");
      }

      // 3. Confirm to the server.
      await confirmUsdc(sig);
    } catch (e) {
      const message = (e as Error)?.message || "USDC checkout failed";
      if (sig) {
        // Broadcast, fate or verification uncertain — never re-sign. The
        // button turns into a confirm-only "Retry verification".
        setPendingUsdcSig(sig);
        setCheckoutError(
          `${message} The payment may still be settling (${sig.slice(0, 8)}…). Use "Retry verification" — it can never be charged twice.`
        );
      } else {
        setCheckoutError(message);
      }
    } finally {
      setUsdcBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          {org.badgeUrl ? (
            <BadgeIcon
              badge={{ orgSlug: org.slug, orgName: org.name, badgeUrl: org.badgeUrl }}
              size={48}
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-ink-700" />
          )}
          <div>
            <h1 className="text-2xl font-bold">{org.name}</h1>
            <Link
              href={`/orgs/${org.slug}`}
              className="text-sm text-ink-400 hover:text-white inline-flex items-center gap-1"
            >
              /orgs/{org.slug} <ExternalLink size={12} />
            </Link>
          </div>
        </div>
      </div>

      {/* Billing summary — explicit pricing formula + live estimated total. */}
      <Card className="p-5">
        <h3 className="font-semibold mb-1">Monthly cost</h3>
        <p className="text-sm text-ink-300">
          ${BASE_PRICE} dollars base + (${SEAT_PRICE} dollars per additional
          affiliate)
        </p>
        <div className="mt-4 flex items-end justify-between gap-3">
          <div className="text-xs text-ink-400">
            Estimated total based on{" "}
            <strong className="text-white">
              {members.length}{" "}
              {members.length === 1 ? "affiliate" : "affiliates"}
            </strong>{" "}
            currently configured.
          </div>
          <div className="text-right">
            <div className="text-3xl font-extrabold tabular-nums leading-none">
              ${monthlyTotal}
            </div>
            <div className="text-[11px] uppercase tracking-widest text-ink-400 font-bold mt-1">
              per month
            </div>
          </div>
        </div>
      </Card>

      {/* Add members */}
      <Card className="p-4">
        <h3 className="font-semibold mb-2">Add a team member</h3>
        <p className="text-xs text-ink-400 mb-3">
          {org.status === "ACTIVE"
            ? `Enter their @-handle. Their badge will appear instantly. Each affiliate adds $${SEAT_PRICE} to your monthly bill.`
            : org.status === "PENDING_PAYMENT"
              ? `Enter their @-handle. Badges switch on once you activate below. Each affiliate adds $${SEAT_PRICE} to your monthly bill.`
              : "Renew below to add or change team members."}
        </p>
        <div className="flex gap-2">
          <div className="flex-1 relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">@</span>
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="username"
              className="w-full h-11 rounded-full bg-ink-800 border border-ink-600 pl-7 pr-4 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
            />
          </div>
          <Button
            onClick={add}
            disabled={
              !handle.trim() ||
              adding ||
              (org.status !== "ACTIVE" && org.status !== "PENDING_PAYMENT")
            }
          >
            {adding ? <Loader2 size={14} className="animate-spin" /> : "Add"}
          </Button>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        {billingNote && (
          <p className="mt-2 text-sm text-green-300">{billingNote}</p>
        )}
      </Card>

      {/* Member list */}
      <div>
        <h3 className="font-semibold mb-2">
          Members ({members.length})
        </h3>
        {members.length === 0 ? (
          <Card className="p-6 text-sm text-ink-400 text-center">
            No members yet. Add someone above.
          </Card>
        ) : (
          <div className="space-y-1">
            {members.map((m) => (
              <Card key={m.id} className="p-3 flex items-center gap-3">
                <Avatar
                  src={m.user.avatarUrl}
                  alt={m.user.username}
                  size={36}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1">
                    <Link
                      href={`/profile/${m.user.username}`}
                      className="font-bold hover:underline truncate"
                    >
                      {m.user.displayName ?? m.user.username}
                    </Link>
                    {org.badgeUrl && (
                      <BadgeIcon
                        badge={{
                          orgSlug: org.slug,
                          orgName: org.name,
                          badgeUrl: org.badgeUrl,
                        }}
                        size={14}
                      />
                    )}
                  </div>
                  <div className="text-xs text-ink-400 truncate">
                    @{m.user.username} · added{" "}
                    {new Date(m.addedAt).toLocaleDateString()}
                  </div>
                </div>
                <button
                  onClick={() => remove(m.id)}
                  className="h-9 w-9 rounded-full text-ink-400 hover:bg-ink-700 hover:text-red-400 inline-flex items-center justify-center transition"
                  aria-label="Remove"
                >
                  <Trash2 size={14} />
                </button>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Activation / RENEWAL — moved to the bottom so creators configure
          their team first, then choose a payment method. Dual rails:
          Stripe card and USDC via connected wallet. The SAME card serves
          three moments (the USDC PATCH extends-not-duplicates, so paying
          from any of them just works):
            • PENDING_PAYMENT / CANCELED → first activation
            • PAST_DUE                  → overdue renewal (perks paused)
            • ACTIVE USDC org within 7 days of currentPeriodEnd →
              "renewal due soon" (USDC has no auto-renew; early renewal
              stacks a full month on the remaining period) */}
      {showBillingCard && (
        <Card className="p-5 border-yellow-500/40 bg-yellow-500/5">
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="text-yellow-400 mt-0.5" />
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold">
                {org.status === "PAST_DUE"
                  ? "Renew your badge program"
                  : renewalDueSoon
                    ? "Renewal due soon"
                    : "Activate your badge program"}
              </h3>
              <p className="text-sm text-ink-300 mt-1">
                {org.status === "PAST_DUE"
                  ? "Your payment is overdue — the gold check, Δ badges and 2× Diamond rewards are paused until you renew. Your account is otherwise unaffected."
                  : renewalDueSoon
                    ? `Your USDC period ends ${periodEndLabel}. USDC doesn't auto-renew — renew now to keep everything live (renewing early stacks a full month on top of what's left).`
                    : "Your organization is set up but not yet billed. Choose how you'd like to pay below."}
              </p>
              <div className="mt-3 rounded-2xl bg-black/40 border border-ink-700 px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="text-xs text-ink-400">
                    {whitelisted
                      ? "Free monthly total"
                      : "Estimated monthly total"}
                  </div>
                  <div className="text-right">
                    {appliedCode && (
                      <div className="text-[11px] text-ink-400 line-through tabular-nums mb-0.5">
                        ${monthlyGross}
                      </div>
                    )}
                    <div
                      className={
                        "text-2xl font-extrabold tabular-nums " +
                        (whitelisted || appliedCode ? "text-green-300" : "")
                      }
                      style={
                        whitelisted || appliedCode
                          ? {
                              textShadow:
                                "0 0 6px rgba(74, 222, 128, 0.7)",
                            }
                          : undefined
                      }
                    >
                      ${monthlyTotal.toFixed(2)}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-ink-400 mt-1">
                  ${BASE_PRICE} dollars base + (${SEAT_PRICE} dollars per
                  additional affiliate) ·{" "}
                  {members.length}{" "}
                  {members.length === 1 ? "affiliate" : "affiliates"}{" "}
                  configured
                  {appliedCode && (
                    <>
                      {" · "}
                      <span className="text-green-300 font-bold">
                        {discountLabel(appliedCode)} (
                        <code className="font-mono">
                          {appliedCode.code}
                        </code>
                        )
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Discount code input — applied live to the total above */}
              {!whitelisted && !appliedCode && (
                <div className="mt-3 flex gap-2">
                  <div className="relative flex-1">
                    <Tag
                      size={12}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
                    />
                    <input
                      value={codeInput}
                      onChange={(e) =>
                        setCodeInput(e.target.value.toUpperCase())
                      }
                      onKeyDown={(e) => e.key === "Enter" && applyCode()}
                      placeholder="Have a discount code?"
                      className="h-10 w-full rounded-full bg-ink-800 border border-ink-600 pl-8 pr-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white text-sm font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={applyCode}
                    disabled={validatingCode || !codeInput.trim()}
                    className="h-10 px-4 rounded-full border border-ink-500 text-white text-sm font-semibold hover:bg-ink-800 disabled:opacity-60 inline-flex items-center justify-center"
                  >
                    {validatingCode ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      "Apply"
                    )}
                  </button>
                </div>
              )}

              {appliedCode && !whitelisted && (
                <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-2xl border border-green-500/40 bg-green-500/5 text-[12px]">
                  <Tag size={12} className="text-green-300" />
                  <span className="text-green-300 font-bold">
                    {appliedCode.code}
                  </span>
                  <span className="text-ink-300">
                    applied · {discountLabel(appliedCode)}
                  </span>
                  <button
                    type="button"
                    onClick={clearCode}
                    className="ml-auto h-6 w-6 rounded-full text-ink-400 hover:bg-ink-800 hover:text-white inline-flex items-center justify-center"
                    aria-label="Remove code"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {whitelisted && (
                <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-2xl border border-green-500/40 bg-green-500/5 text-[12px]">
                  <Check size={12} className="text-green-300" />
                  <span className="text-green-300 font-bold">
                    Free access
                  </span>
                  <span className="text-ink-300">
                    You're on the org-badge whitelist — activate at no cost.
                  </span>
                </div>
              )}

              {/* Referral — optional, per-purchase, clearly distinct from
                  the discount code: it never changes the price, it names
                  who gets credited for this purchase. Prefilled with the
                  signup referrer; always editable. */}
              {!whitelisted && (
                <div className="mt-3">
                  <div className="relative">
                    <UserPlus
                      size={12}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
                    />
                    <input
                      value={refInput}
                      onChange={(e) => {
                        setRefPrefilled(false);
                        setRefInput(e.target.value);
                      }}
                      placeholder="Referred by — code or @handle (optional, doesn't change the price)"
                      spellCheck={false}
                      autoComplete="off"
                      className={
                        "h-10 w-full rounded-full bg-ink-800 border pl-8 pr-3 text-white placeholder:text-ink-400 focus:outline-none text-sm " +
                        (refState === "invalid" || refState === "self"
                          ? "border-red-500/50 focus:border-red-400"
                          : refState === "valid"
                            ? "border-green-500/40 focus:border-green-400"
                            : "border-ink-600 focus:border-white")
                      }
                    />
                  </div>
                  {refState !== "idle" && (
                    <p
                      className={
                        "mt-1 pl-3 text-[11px] " +
                        (refState === "valid"
                          ? "text-green-300"
                          : refState === "checking"
                            ? "text-ink-400"
                            : "text-red-400")
                      }
                    >
                      {refState === "checking"
                        ? "Checking…"
                        : refState === "valid"
                          ? `✓ Referred by @${refWho}${refPrefilled ? " (your signup referrer — editable)" : ""}`
                          : refState === "self"
                            ? "That's you — name someone else."
                            : "Unknown referral code or @handle."}
                    </p>
                  )}
                </div>
              )}

              {/* Two-button checkout — Stripe card on the left, USDC on the right.
                  When whitelisted, both buttons activate for free. */}
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={payWithCard}
                  disabled={stripeBusy}
                  className="w-full h-12 rounded-2xl bg-white text-black font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-200 transition disabled:opacity-60"
                >
                  {stripeBusy ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : whitelisted ? (
                    <Check size={16} />
                  ) : (
                    <CreditCard size={16} />
                  )}
                  {whitelisted
                    ? "Activate (free)"
                    : isRenewal
                      ? "Renew with card"
                      : "Pay with card"}
                </button>
                <button
                  type="button"
                  onClick={payWithUsdc}
                  disabled={usdcBusy}
                  className="w-full h-12 rounded-2xl border border-white text-white font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-ink-800 transition disabled:opacity-60"
                >
                  {usdcBusy ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : whitelisted ? (
                    <Check size={16} />
                  ) : (
                    <Wallet size={16} />
                  )}
                  {whitelisted
                    ? "Activate (free)"
                    : pendingUsdcSig
                      ? "Retry verification"
                      : isRenewal
                        ? "Renew now (USDC)"
                        : "Pay with USDC"}
                </button>
              </div>

              {/* Wallet logos to set expectation about which wallets work */}
              <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-400">
                <Wallet size={12} />
                <span>
                  USDC is paid on Solana from your Sigma Wallet
                  {wallet.usdcBalance !== null
                    ? ` · $${wallet.usdcBalance.toFixed(2)} available`
                    : ""}
                </span>
              </div>

              {checkoutError && (
                <p className="mt-2 text-sm text-red-400">{checkoutError}</p>
              )}

              {/* Cancel — wipes the pending org. Only offered while the
                  org has never activated (a PAST_DUE/renewal card must
                  not dangle a delete next to the renew buttons). */}
              {org.status === "PENDING_PAYMENT" && (
              <div className="mt-4 pt-3 border-t border-ink-700">
                <button
                  type="button"
                  onClick={cancelOrg}
                  disabled={cancelling}
                  className="w-full h-10 rounded-full text-sm font-semibold text-red-400 hover:bg-red-500/10 transition inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {cancelling ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <X size={14} />
                  )}
                  Cancel organization setup
                </button>
                <p className="mt-1 text-[11px] text-ink-500 text-center">
                  Deletes this pending organization and returns you to the
                  organizations list.
                </p>
              </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Already-active confirmation — small green tile so admins know they're
          subscribed and how to cancel. */}
      {org.status === "ACTIVE" && (
        <Card className="p-4 border-green-500/40 bg-green-500/5">
          <div className="flex items-center gap-3">
            <Check size={18} className="text-green-400" />
            <div className="flex-1">
              <div className="font-semibold">
                Subscription active · ${monthlyGross}/mo
              </div>
              <div className="text-xs text-ink-400">
                Renews{" "}
                {org.currentPeriodEnd
                  ? new Date(org.currentPeriodEnd).toLocaleDateString()
                  : "monthly"}
                . Manage billing in /settings.
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Map server-side error codes to readable strings for the UI. */
function humanizeCodeError(code: string | undefined): string {
  switch (code) {
    case "CODE_NOT_FOUND":
      return "We couldn't find that code.";
    case "CODE_INACTIVE":
      return "That code is paused.";
    case "CODE_EXPIRED":
      return "That code has expired.";
    case "CODE_REDEMPTION_LIMIT":
      return "That code has hit its redemption limit.";
    case "CODE_REQUIRED":
      return "Enter a discount code.";
    case "DISCOUNT_UNAVAILABLE":
      return "We couldn't apply that discount just now — please try again.";
    case "UNAUTHORIZED":
      return "Sign in to continue.";
    case "FORBIDDEN":
      return "You don't have permission to do that.";
    case "CANNOT_DELETE_BILLED_ORG":
      return "This organization still has a live card subscription — it can't be deleted until that subscription ends.";
    case "CANNOT_DELETE_ACTIVE_ORG":
      return "An active organization can't be deleted.";
    case "ORG_NOT_ACTIVE":
      return "Renew your badge program before changing your team.";
    case "USER_NOT_FOUND":
      return "No Sigma account has that @handle.";
    case "SUBSCRIPTION_EXISTS":
      return "This organization already has a card subscription — it renews automatically.";
    case "BILLED_BY_CARD":
      return "This organization is billed by card and in good standing — no USDC payment is needed.";
    case "WALLET_NOT_REGISTERED":
      return "Your Sigma Wallet isn't linked to your account yet — sign in again, or pay with card.";
    case "PAYMENT_NOT_VERIFIED":
      return "We couldn't verify that USDC transfer from your Sigma Wallet yet.";
    case "VERIFICATION_UNAVAILABLE":
      return "Payment verification is temporarily unavailable.";
    case "SIGNATURE_ALREADY_USED":
      return "That payment was already used for another purchase.";
    case "REFERRAL_INVALID":
      return "That referral code or @handle didn't resolve — fix or clear it.";
    default:
      return code ?? "Something went wrong.";
  }
}
