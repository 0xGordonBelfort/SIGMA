"use client";

import { useState } from "react";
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
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { BadgeIcon } from "@/components/org/BadgeIcon";
import { PhantomLogo, MetaMaskLogo } from "@/components/wallet/WalletLogos";

interface OrgSummary {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  badgeUrl: string | null;
  status: string;
  currentPeriodEnd: string | null;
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
  // Checkout state
  const [usdcBusy, setUsdcBusy] = useState(false);
  const [stripeBusy, setStripeBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // Discount code state — applied at checkout. Validating returns the
  // resolved % off; redemption only counts when checkout completes.
  const [codeInput, setCodeInput] = useState("");
  const [appliedCode, setAppliedCode] = useState<{
    code: string;
    percentOff: number;
  } | null>(null);
  const [whitelisted, setWhitelisted] = useState(false);
  const [validatingCode, setValidatingCode] = useState(false);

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
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      router.replace("/orgs");
    } catch (e) {
      setCheckoutError((e as Error).message);
      setCancelling(false);
    }
  }

  async function add() {
    setError(null);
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
        throw new Error(data.error ?? "Failed to add member");
      }
      setMembers((m) => {
        if (m.some((x) => x.user.id === data.member.user.id)) return m;
        return [data.member, ...m];
      });
      setHandle("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function remove(memberId: string) {
    const before = members;
    setMembers((m) => m.filter((x) => x.id !== memberId));
    const res = await fetch(`/api/orgs/${org.slug}/members/${memberId}`, {
      method: "DELETE",
    });
    if (!res.ok) setMembers(before);
  }

  const monthlyGross = BASE_PRICE + members.length * SEAT_PRICE;
  // Whitelist trumps everything; otherwise apply the % off if a code is
  // applied. Rounded to cents-precision so the displayed total matches
  // what the API will charge.
  function applyDiscount(usd: number, percentOff: number): number {
    const cents = Math.round(usd * 100 * (100 - percentOff) / 100);
    return cents / 100;
  }
  const monthlyTotal = whitelisted
    ? 0
    : appliedCode
      ? applyDiscount(monthlyGross, appliedCode.percentOff)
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

  // USDC checkout — asks the API for the destination wallet + amount, then
  // signs and sends a token transfer via the user's connected Phantom or
  // MetaMask. Falls back to Stripe if no wallet is detected.
  async function payWithUsdc() {
    setCheckoutError(null);
    setUsdcBusy(true);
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

      // 2. Detect a connected wallet. Phantom (Solana) is the native USDC
      //    path; MetaMask falls through to a stub for the Ethereum chain
      //    (we don't yet route Eth USDC server-side, so bail with a clear
      //    message until that's wired).
      const phantom =
        (window as any).phantom?.solana ?? (window as any).solana;
      if (phantom?.isPhantom) {
        // Phantom path — use Solana web3 to send a SPL token transfer.
        // We dynamically import so the page bundle stays light for users
        // who only use Stripe.
        const [{ Connection, PublicKey, Transaction }, splToken] =
          await Promise.all([
            import("@solana/web3.js"),
            import("@solana/spl-token"),
          ]);
        const connect = await phantom.connect();
        const sender = new PublicKey(connect.publicKey.toString());
        const recipient = new PublicKey(initData.destination);
        const mint = new PublicKey(initData.mint);
        const conn = new Connection(SOLANA_RPC_URL);
        const senderAta = await splToken.getAssociatedTokenAddress(
          mint,
          sender
        );
        const recipientAta = await splToken.getAssociatedTokenAddress(
          mint,
          recipient
        );
        const ix = splToken.createTransferInstruction(
          senderAta,
          recipientAta,
          sender,
          BigInt(initData.amountAtomic)
        );
        const tx = new Transaction().add(ix);
        tx.feePayer = sender;
        const { blockhash } = await conn.getLatestBlockhash();
        tx.recentBlockhash = blockhash;
        const signed = await phantom.signAndSendTransaction(tx);
        const txHash = signed.signature ?? signed;

        // 3. Confirm to the server.
        const confirmRes = await fetch(
          `/api/orgs/${org.slug}/checkout/usdc`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            // The code determines the discounted amount the server
            // verifies on-chain — must match what was quoted at init.
            body: JSON.stringify({
              txHash,
              discountCode: appliedCode?.code ?? null,
            }),
          }
        );
        if (!confirmRes.ok) {
          const data = await confirmRes.json().catch(() => ({}));
          throw new Error(data.error ?? "Confirmation failed");
        }
        // Reload so the dashboard reflects the ACTIVE state.
        window.location.reload();
      } else if ((window as any).ethereum?.isMetaMask) {
        throw new Error(
          "MetaMask USDC checkout is coming soon. Please use Phantom or pay with card for now."
        );
      } else {
        throw new Error(
          "No wallet detected. Connect Phantom in the top-left, or pay with card instead."
        );
      }
    } catch (e: any) {
      setCheckoutError(e?.message ?? "USDC checkout failed");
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
          Enter their @-handle. Their badge will appear instantly. Each
          affiliate adds ${SEAT_PRICE} to your monthly bill.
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
          <Button onClick={add} disabled={!handle.trim() || adding}>
            {adding ? <Loader2 size={14} className="animate-spin" /> : "Add"}
          </Button>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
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

      {/* Activation — moved to the bottom so creators configure their team
          first, then choose a payment method. Dual rails: Stripe card and
          USDC via connected wallet. */}
      {org.status !== "ACTIVE" && (
        <Card className="p-5 border-yellow-500/40 bg-yellow-500/5">
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="text-yellow-400 mt-0.5" />
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold">Activate your badge program</h3>
              <p className="text-sm text-ink-300 mt-1">
                Your organization is set up but not yet billed. Choose how
                you'd like to pay below.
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
                        {appliedCode.percentOff}% off (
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
                    applied · {appliedCode.percentOff}% off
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
                  {whitelisted ? "Activate (free)" : "Pay with card"}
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
                  {whitelisted ? "Activate (free)" : "Pay with USDC"}
                </button>
              </div>

              {/* Wallet logos to set expectation about which wallets work */}
              <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-400">
                <span>Connected wallet payment via</span>
                <PhantomLogo size={16} />
                <span>Phantom</span>
                <span className="text-ink-600">·</span>
                <MetaMaskLogo size={16} />
                <span>MetaMask</span>
              </div>

              {checkoutError && (
                <p className="mt-2 text-sm text-red-400">{checkoutError}</p>
              )}

              {/* Cancel — wipes the pending org. Only offered while not yet
                  ACTIVE (the API enforces the same rule). */}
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
    case "UNAUTHORIZED":
      return "Sign in to continue.";
    case "FORBIDDEN":
      return "You don't have permission to do that.";
    default:
      return code ?? "Something went wrong.";
  }
}
