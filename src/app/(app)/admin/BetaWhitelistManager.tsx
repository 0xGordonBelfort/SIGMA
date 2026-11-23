"use client";

// Beta Whitelist — Sigma @handles (User.username, not X) allowed to trade
// Perps on the test network from anywhere, past the region fence. One
// component, two mount points: the "Beta Whitelist" card in
// FounderToolsSection and the "Beta Whitelist" section of the /admin Tools
// drawer. No gate of its own: both callers render it for admins only, and
// every route under /api/admin/perps-whitelist enforces requireAdmin().
//
// Flow: type a handle → Resolve (avatar, @username, display name, embedded
// EVM address or "No wallet yet") → Add. The list shows every entry with
// Remove (soft revoke) or Re-add. A missing table says so instead of an
// empty list. Dates are formatted from the server's ISO string, never
// against the clock during render.
//
// Above the list: the test-network faucet links, each with Copy, for the
// founder to paste into the pinned tester message (testers also see the
// venue's link as "Get test funds" in the Perps deposit sheet).
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { CIRCLE_TESTNET_FAUCET_URL, PERPS_TESTNET_FAUCET_URL } from "@/features/perps/config";

interface Preview {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  evmAddress: string | null;
}

interface Entry {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  evmAddress: string | null;
  active: boolean;
  createdAt: string;
  addedBy: { username: string } | null;
}

const API = "/api/admin/perps-whitelist";

/** The faucet rows: the venue's drip (perps dollars straight to the account,
 *  only for addresses with a mainnet deposit) and Circle's (Arbitrum Sepolia
 *  dollars for any address, moved in with Deposit). */
const FAUCETS: { url: string; note: string }[] = PERPS_TESTNET_FAUCET_URL
  ? [
      { url: PERPS_TESTNET_FAUCET_URL, note: "Only for addresses that have deposited on mainnet." },
      { url: CIRCLE_TESTNET_FAUCET_URL, note: "Any address: pick Arbitrum Sepolia, then Deposit." },
    ]
  : [];

function FaucetRow({ url, note }: { url: string; note: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <code className="block truncate font-mono text-[11px] text-white">{url}</code>
        <div className="truncate text-[11px] text-ink-400">{note}</div>
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(url)
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

async function failure(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (data.error === "FORBIDDEN") return "Not signed in as an admin.";
  return data.message ?? `HTTP ${res.status}`;
}

export function BetaWhitelistManager() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);

  const [handle, setHandle] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [resolving, setResolving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function refresh() {
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (res.status === 503) {
        setTableMissing(true);
        setListError(null);
        return;
      }
      if (!res.ok) throw new Error(await failure(res));
      const data = (await res.json()) as { entries?: Entry[] };
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      setTableMissing(false);
      setListError(null);
    } catch (e) {
      setListError((e as Error).message || "Couldn't load the list.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const clean = handle.trim().replace(/^@/, "");

  async function resolve() {
    if (!clean || resolving) return;
    setError(null);
    setPreview(null);
    setResolving(true);
    try {
      const res = await fetch(`${API}?resolve=${encodeURIComponent(clean)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await failure(res));
      const data = (await res.json()) as { preview: Preview };
      setPreview(data.preview);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setResolving(false);
    }
  }

  async function add() {
    if (!preview || adding) return;
    setError(null);
    setAdding(true);
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle: preview.username }),
      });
      if (res.status === 503) {
        setTableMissing(true);
        throw new Error("Whitelist table missing");
      }
      if (!res.ok) throw new Error(await failure(res));
      setHandle("");
      setPreview(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function setActive(id: string, active: boolean) {
    if (busyId) return;
    setError(null);
    setBusyId(id);
    try {
      const res = await fetch(`${API}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ active }),
      });
      if (!res.ok) throw new Error(await failure(res));
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3">
      {FAUCETS.length > 0 && (
        <Card className="space-y-2 p-3">
          {FAUCETS.map((f) => (
            <FaucetRow key={f.url} url={f.url} note={f.note} />
          ))}
        </Card>
      )}
      <Card className="p-4">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] items-start">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">@</span>
            <Input
              value={handle}
              onChange={(e) => {
                setHandle(e.target.value.replace(/^@/, ""));
                setPreview(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && void resolve()}
              placeholder="Sigma handle"
              aria-label="Sigma handle"
              maxLength={41}
              className="pl-7"
            />
          </div>
          <Button variant="secondary" onClick={() => void resolve()} disabled={!clean || resolving}>
            {resolving ? <Loader2 size={14} className="animate-spin" /> : "Resolve"}
          </Button>
        </div>

        {preview && (
          <div className="mt-3 flex items-center gap-3">
            <Avatar src={preview.avatarUrl} alt={preview.username} size={32} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold">@{preview.username}</div>
              {preview.displayName && <div className="truncate text-xs text-ink-300">{preview.displayName}</div>}
              <code className="block truncate font-mono text-[11px] text-ink-400">
                {preview.evmAddress ?? "No wallet yet"}
              </code>
            </div>
            <Button onClick={() => void add()} disabled={adding || tableMissing}>
              {adding ? <Loader2 size={14} className="animate-spin" /> : "Add"}
            </Button>
          </div>
        )}
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      </Card>

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 size={18} className="animate-spin text-ink-400" />
        </div>
      ) : tableMissing ? (
        <Card className="border-amber-400/40 bg-amber-400/5 p-4 text-sm font-semibold text-amber-300">
          Whitelist table missing
        </Card>
      ) : listError ? (
        <Card className="border-amber-400/40 bg-amber-400/5 p-4 text-sm text-amber-300">
          <p className="font-semibold">{listError}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void refresh();
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[12px] font-bold text-amber-200 transition hover:bg-amber-400/20"
          >
            Try again
          </button>
        </Card>
      ) : entries.length === 0 ? null : (
        <div className="space-y-1">
          {entries.map((e) => (
            <Card key={e.id} className={cn("flex items-center gap-3 p-3", !e.active && "opacity-60")}>
              <Avatar src={e.avatarUrl} alt={e.username} size={28} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">@{e.username}</div>
                <code className="block truncate font-mono text-[11px] text-ink-400">
                  {e.evmAddress ?? "No wallet yet"}
                </code>
                <div className="truncate text-[11px] text-ink-400">
                  {e.addedBy ? `@${e.addedBy.username}` : "—"} · {e.createdAt.slice(0, 10)}
                </div>
              </div>
              <span
                className={cn(
                  "rounded-full border px-2 py-px text-[10px] font-bold uppercase tracking-wider",
                  e.active ? "border-emerald-400/40 text-emerald-300" : "border-ink-600 text-ink-400"
                )}
              >
                {e.active ? "Active" : "Revoked"}
              </span>
              <Button
                size="sm"
                variant={e.active ? "ghost" : "secondary"}
                disabled={busyId != null}
                onClick={() => void setActive(e.id, !e.active)}
              >
                {busyId === e.id ? <Loader2 size={12} className="animate-spin" /> : e.active ? "Remove" : "Re-add"}
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
