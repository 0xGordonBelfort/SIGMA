"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2 } from "lucide-react";
import { Input, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { formatUsd, priceUsd } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export default function NewOrgPage() {
  const router = useRouter();
  // Platform-aware org pricing — web sees $99 / $9, in-app sees $129 / $12.
  const platform = usePlatform();
  const orgBase = formatUsd(priceUsd("orgBaseMonthly", platform));
  const seatPrice = formatUsd(priceUsd("orgPerSeatMonthly", platform));
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [badgeUrl, setBadgeUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleBadge(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/org-badge", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Badge upload failed (${res.status})`);
      }
      const { publicUrl } = await res.json();
      setBadgeUrl(publicUrl);
    } catch (err) {
      console.error("[org-badge upload]", err);
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  // Mirror POST /api/orgs (CreateSchema): name 2–80 chars, website an
  // http(s) URL when given. Without this, Create was enabled for input the
  // API can only refuse.
  const nameOk = name.trim().length >= 2 && name.length <= 80;
  const websiteOk = !websiteUrl || isHttpUrl(websiteUrl);
  const canCreate = nameOk && websiteOk;

  async function create() {
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/orgs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          description: description || undefined,
          websiteUrl: websiteUrl || undefined,
          badgeUrl: badgeUrl || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create organization");
      router.replace(`/orgs/${data.org.slug}/dashboard`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">Create an organization</h1>
      <p className="text-sm text-ink-400 mb-6">
        {orgBase}/mo for the badge program + {seatPrice}/mo per team member
        added. You can add and remove members anytime.
      </p>

      <div className="space-y-4">
        <div>
          <label className="text-sm text-ink-300 mb-2 block">Badge image</label>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="relative w-20 h-20 shrink-0 rounded-2xl bg-ink-800 border border-ink-600 hover:border-white transition flex items-center justify-center overflow-hidden"
              disabled={uploading}
            >
              {badgeUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={badgeUrl} alt="badge" className="w-full h-full object-cover" />
              ) : uploading ? (
                <Loader2 size={20} className="animate-spin text-ink-400" />
              ) : (
                <Camera size={20} className="text-ink-400" />
              )}
            </button>
            <div className="text-xs text-ink-400 max-w-xs">
              Square PNG/SVG works best. This shows up next to every team
              member's name throughout Sigma.
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleBadge}
            />
          </div>
        </div>

        <div>
          <label className="text-sm text-ink-300 mb-1 block">Organization name</label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Acme Labs"
            maxLength={80}
            required
          />
          {name.length > 0 && !nameOk && (
            <p className="mt-1 text-xs text-red-400">Use at least 2 characters.</p>
          )}
        </div>

        <div>
          <label className="text-sm text-ink-300 mb-1 block">
            Description (optional)
          </label>
          <Textarea
            rows={3}
            maxLength={280}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What does your org do?"
          />
        </div>

        <div>
          <label className="text-sm text-ink-300 mb-1 block">
            Website (optional)
          </label>
          <Input
            type="url"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="https://acmelabs.xyz"
          />
          {!websiteOk && (
            <p className="mt-1 text-xs text-red-400">
              Enter a full link starting with http:// or https://.
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              // Pre-creation cancel — there's nothing on the server yet, so
              // we just discard local state and route back to the list.
              if (
                name ||
                description ||
                websiteUrl ||
                badgeUrl
              ) {
                if (
                  !confirm(
                    "Discard this organization? Your unsaved changes will be lost."
                  )
                ) {
                  return;
                }
              }
              router.replace("/orgs");
            }}
            disabled={creating}
            className="h-11 px-5 rounded-full border border-ink-500 text-white font-semibold text-sm hover:bg-ink-800 transition disabled:opacity-50"
          >
            Cancel
          </button>
          <Button
            onClick={create}
            disabled={!canCreate || creating}
            className="flex-1"
          >
            {creating ? "Creating…" : "Create organization"}
          </Button>
        </div>
        <p className="text-xs text-ink-400 text-center">
          You'll start the {orgBase}/mo subscription on the next page.
        </p>
        {error && <p className="text-red-400 text-sm">{error}</p>}
      </div>
    </div>
  );
}
