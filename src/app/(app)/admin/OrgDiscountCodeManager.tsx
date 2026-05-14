"use client";

// Founder-only manager for org-checkout discount codes. Admins can
// create, pause, edit, and delete codes; redemption count is read-only.
import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2, Eye, EyeOff } from "lucide-react";
import { Card } from "@/components/ui/Card";

interface DiscountCode {
  id: string;
  code: string;
  percentOff: number;
  active: boolean;
  maxRedemptions: number | null;
  redemptionCount: number;
  expiresAt: string | null;
  note: string | null;
  createdAt: string;
  createdBy: { username: string };
}

export function OrgDiscountCodeManager() {
  const [codes, setCodes] = useState<DiscountCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add-form state
  const [newCode, setNewCode] = useState("");
  const [newPercent, setNewPercent] = useState("25");
  const [newMax, setNewMax] = useState("");
  const [newExpiry, setNewExpiry] = useState("");
  const [newNote, setNewNote] = useState("");
  const [creating, setCreating] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/org-discount-codes", {
        cache: "no-store",
      });
      const data = await res.json();
      setCodes(data.codes ?? []);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function createCode() {
    setError(null);
    const code = newCode.trim();
    const pct = Number(newPercent);
    if (!code) return setError("Enter a code.");
    if (!Number.isFinite(pct) || pct < 1 || pct > 100) {
      return setError("Percent off must be between 1 and 100.");
    }
    setCreating(true);
    try {
      const body: any = {
        code,
        percentOff: pct,
        ...(newMax.trim() ? { maxRedemptions: Number(newMax) } : {}),
        ...(newExpiry
          ? {
              expiresAt: new Date(`${newExpiry}T23:59:59`).toISOString(),
            }
          : {}),
        ...(newNote.trim() ? { note: newNote.trim() } : {}),
      };
      const res = await fetch("/api/admin/org-discount-codes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Create failed");
      setNewCode("");
      setNewPercent("25");
      setNewMax("");
      setNewExpiry("");
      setNewNote("");
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  async function toggleActive(c: DiscountCode) {
    const next = !c.active;
    setCodes((prev) =>
      prev.map((x) => (x.id === c.id ? { ...x, active: next } : x))
    );
    await fetch(`/api/admin/org-discount-codes/${c.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: next }),
    });
  }

  async function remove(id: string) {
    if (!confirm("Delete this code? Redemption history is wiped.")) return;
    const before = codes;
    setCodes((prev) => prev.filter((c) => c.id !== id));
    const res = await fetch(`/api/admin/org-discount-codes/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) setCodes(before);
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          Org discount codes
        </h2>
        <span className="text-[11px] text-ink-400">
          Apply a % off at org checkout. One code per checkout.
        </span>
      </div>

      {/* Create form */}
      <Card className="p-4 mb-3">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <input
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && createCode()}
            placeholder="Code (e.g. LAUNCH50)"
            className="h-10 rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white sm:col-span-2"
          />
          <input
            type="number"
            min={1}
            max={100}
            value={newPercent}
            onChange={(e) => setNewPercent(e.target.value)}
            placeholder="% off"
            className="h-10 rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
          />
          <input
            type="number"
            min={1}
            value={newMax}
            onChange={(e) => setNewMax(e.target.value)}
            placeholder="Max uses (∞)"
            className="h-10 rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
          />
          <input
            type="date"
            value={newExpiry}
            onChange={(e) => setNewExpiry(e.target.value)}
            className="h-10 rounded-full bg-ink-800 border border-ink-600 px-3 text-white focus:outline-none focus:border-white"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 mt-2">
          <input
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Note (optional — e.g. 'Launch week promo')"
            className="h-10 rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
          />
          <button
            type="button"
            onClick={createCode}
            disabled={creating || !newCode.trim()}
            className="h-10 px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {creating ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Plus size={14} />
            )}
            Create code
          </button>
        </div>
        {error && <p className="text-red-400 text-sm mt-2">{error}</p>}
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-ink-400 text-center">Loading…</Card>
      ) : codes.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No discount codes yet. Create one above.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-800/60 text-[10px] uppercase tracking-widest text-ink-400 font-bold">
              <tr>
                <th className="text-left px-3 py-2">Code</th>
                <th className="text-right px-3 py-2 w-20">% off</th>
                <th className="text-right px-3 py-2 w-28">Used</th>
                <th className="text-left px-3 py-2 hidden sm:table-cell">
                  Expires
                </th>
                <th className="text-left px-3 py-2 hidden md:table-cell">
                  Note
                </th>
                <th className="text-center px-3 py-2 w-16">Live</th>
                <th className="px-3 py-2 w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {codes.map((c) => (
                <tr key={c.id} className="hover:bg-ink-800/40">
                  <td className="px-3 py-2 font-mono font-bold">
                    {c.code}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {c.percentOff}%
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {c.redemptionCount}
                    {c.maxRedemptions !== null
                      ? ` / ${c.maxRedemptions}`
                      : ""}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-ink-300 hidden sm:table-cell">
                    {c.expiresAt
                      ? new Date(c.expiresAt).toLocaleDateString()
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-ink-400 truncate max-w-[20ch] hidden md:table-cell">
                    {c.note ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => toggleActive(c)}
                      title={c.active ? "Pause" : "Activate"}
                      className="h-7 w-7 rounded-full hover:bg-ink-700 inline-flex items-center justify-center text-ink-300"
                    >
                      {c.active ? (
                        <Eye size={13} className="text-green-400" />
                      ) : (
                        <EyeOff size={13} />
                      )}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => remove(c.id)}
                      title="Delete"
                      className="h-7 w-7 rounded-full hover:bg-red-500/15 inline-flex items-center justify-center text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
