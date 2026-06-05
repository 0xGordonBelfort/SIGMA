"use client";

// Founder-only merch manager. Renders the catalog as a table with edit
// and delete actions; a single modal handles add and edit (it loads the
// existing item into the form when editing). Image upload uses the same
// server-proxy S3 pattern the rest of the app uses.
import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Loader2,
  Plus,
  Pencil,
  Trash2,
  X,
  Eye,
  EyeOff,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";

interface MerchItem {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceUsdCents: number;
  stripeProductId: string | null;
  active: boolean;
  createdAt: string;
}

export function MerchManager() {
  const [items, setItems] = useState<MerchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<MerchItem | null>(null);
  const [adding, setAdding] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const res = await fetch("/api/merch", { cache: "no-store" });
      const data = await res.json();
      setItems(data.items ?? []);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);

  async function deleteItem(id: string) {
    if (!confirm("Delete this item?")) return;
    const res = await fetch(`/api/merch/${id}`, { method: "DELETE" });
    if (res.ok) setItems((prev) => prev.filter((x) => x.id !== id));
  }

  async function toggleActive(item: MerchItem) {
    const next = !item.active;
    setItems((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, active: next } : x))
    );
    await fetch(`/api/merch/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: next }),
    });
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          Merchandise
        </h2>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="h-9 px-3 rounded-full bg-white text-black text-xs font-bold inline-flex items-center gap-1.5 hover:bg-ink-200 transition"
        >
          <Plus size={14} />
          Add item
        </button>
      </div>

      {loading ? (
        <Card className="p-6 text-sm text-ink-400 text-center">Loading…</Card>
      ) : items.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No items yet. Click <strong>Add item</strong> to publish your
          first product.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-800/60 text-[10px] uppercase tracking-widest text-ink-400 font-bold">
              <tr>
                <th className="text-left px-3 py-2 w-14">Image</th>
                <th className="text-left px-3 py-2">Name</th>
                <th className="text-right px-3 py-2 w-24">Price</th>
                <th className="text-left px-3 py-2 hidden sm:table-cell">
                  Stripe ID
                </th>
                <th className="text-center px-3 py-2 w-16">Live</th>
                <th className="px-3 py-2 w-24" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {items.map((item) => (
                <tr key={item.id} className="hover:bg-ink-800/40">
                  <td className="px-3 py-2">
                    {item.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-10 h-10 rounded-md object-cover border border-ink-600"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-md bg-ink-800 border border-ink-600" />
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-bold truncate">{item.name}</div>
                    {item.description && (
                      <div className="text-[11px] text-ink-400 truncate max-w-[28ch]">
                        {item.description}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-mono">
                    ${(item.priceUsdCents / 100).toFixed(2)}
                  </td>
                  <td className="px-3 py-2 hidden sm:table-cell">
                    <code className="text-[11px] text-ink-300 truncate inline-block max-w-[18ch]">
                      {item.stripeProductId ?? "—"}
                    </code>
                  </td>
                  <td className="px-3 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => toggleActive(item)}
                      title={item.active ? "Hide from store" : "Show in store"}
                      className="h-7 w-7 rounded-full hover:bg-ink-700 inline-flex items-center justify-center text-ink-300"
                    >
                      {item.active ? (
                        <Eye size={13} className="text-green-400" />
                      ) : (
                        <EyeOff size={13} />
                      )}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditing(item)}
                        title="Edit"
                        className="h-7 w-7 rounded-full hover:bg-ink-700 inline-flex items-center justify-center text-ink-200"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteItem(item.id)}
                        title="Delete"
                        className="h-7 w-7 rounded-full hover:bg-red-500/15 inline-flex items-center justify-center text-red-400"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(adding || editing) && (
        <MerchEditor
          initial={editing}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSaved={() => {
            setAdding(false);
            setEditing(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function MerchEditor({
  initial,
  onClose,
  onSaved,
}: {
  initial: MerchItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [imageUrl, setImageUrl] = useState<string | null>(
    initial?.imageUrl ?? null
  );
  const [priceDollars, setPriceDollars] = useState<string>(
    initial ? (initial.priceUsdCents / 100).toFixed(2) : ""
  );
  const [stripeProductId, setStripeProductId] = useState(
    initial?.stripeProductId ?? ""
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function uploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/merch", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? `Upload failed (${res.status})`);
      }
      const { publicUrl } = await res.json();
      setImageUrl(publicUrl);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setError(null);
    const cents = Math.round(Number(priceDollars) * 100);
    if (!name.trim()) return setError("Name is required.");
    if (!Number.isFinite(cents) || cents < 0) {
      return setError("Enter a valid price (e.g. 25.00).");
    }
    setSaving(true);
    try {
      const url = initial ? `/api/merch/${initial.id}` : "/api/merch";
      const res = await fetch(url, {
        method: initial ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || null,
          imageUrl: imageUrl || null,
          priceUsdCents: cents,
          stripeProductId: stripeProductId.trim() || null,
          active,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? `Save failed (${res.status})`);
      }
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-start justify-center pt-10 px-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-lg bg-ink-800 border border-ink-500 rounded-3xl overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight">
            {initial ? "Edit item" : "Add item"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 pb-5 space-y-3">
          {/* Image */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
              Image
            </label>
            {imageUrl ? (
              <div className="relative rounded-2xl overflow-hidden border border-ink-600 aspect-[4/3] bg-ink-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl}
                  alt="merch"
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-2 right-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                    className="h-8 px-3 rounded-full bg-black/70 text-white text-xs font-semibold border border-ink-400 inline-flex items-center gap-1.5"
                  >
                    <Camera size={12} />
                    {uploading ? "Uploading…" : "Change"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageUrl(null)}
                    className="h-8 w-8 rounded-full bg-black/70 text-white border border-ink-400 inline-flex items-center justify-center"
                    aria-label="Remove"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="w-full aspect-[4/3] rounded-2xl border border-dashed border-ink-600 hover:border-white transition flex flex-col items-center justify-center gap-2 bg-ink-800/40"
              >
                {uploading ? (
                  <Loader2 size={20} className="animate-spin text-ink-400" />
                ) : (
                  <>
                    <Camera size={20} className="text-ink-400" />
                    <span className="text-sm text-ink-400">
                      Upload product image
                    </span>
                  </>
                )}
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={uploadImage}
            />
          </div>

          {/* Name */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
              Name
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Sigma tee — black"
            />
          </div>

          {/* Description */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
              Description
            </label>
            <Textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="100% cotton, screen-printed Σ logo, ships worldwide."
            />
          </div>

          {/* Price + Stripe */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
                Price (USD)
              </label>
              <Input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                value={priceDollars}
                onChange={(e) => setPriceDollars(e.target.value)}
                placeholder="25.00"
              />
            </div>
            <div>
              <label className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block">
                Stripe ID
              </label>
              <Input
                value={stripeProductId}
                onChange={(e) => setStripeProductId(e.target.value)}
                placeholder="price_… (optional)"
              />
            </div>
          </div>

          {/* Active toggle */}
          <label className="flex items-center gap-3 px-3 py-2.5 rounded-2xl border border-ink-600 cursor-pointer">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 accent-white"
            />
            <div className="text-sm">
              <div className="text-white font-semibold">Visible in store</div>
              <div className="text-xs text-ink-400">
                Uncheck to hide without deleting.
              </div>
            </div>
          </label>

          {error && <p className="text-red-400 text-sm">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-10 px-4 rounded-full border border-ink-500 text-white font-semibold text-sm hover:bg-ink-800"
            >
              Cancel
            </button>
            <Button
              onClick={save}
              disabled={saving || !name.trim()}
              className="px-5"
            >
              {saving ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 size={14} className="animate-spin" /> Saving…
                </span>
              ) : initial ? (
                "Save changes"
              ) : (
                "Add item"
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
