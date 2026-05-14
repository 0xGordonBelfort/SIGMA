"use client";

// Settings landing form. Profile-editing fields (avatar, banner,
// handle, display name, bio, website) used to live here but they've
// been moved to the dedicated Edit Profile page so this form only
// covers settings-specific content:
//
//   - Top-level category nav (Your account / Timeline / Privacy /
//     Notifications / Accessibility / Additional resources)
//   - Founder Badge gating disclaimer + founder-only upload
//   - Wallets (Solana / Bitcoin / Ethereum / Dogecoin)
//   - Privacy toggle (Private profile)
//   - Save / Cancel
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Camera } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { SettingsCategoryNav } from "./SettingsCategoryNav";

interface InitialState {
  walletAddress: string;
  bitcoinAddress: string;
  ethereumAddress: string;
  dogecoinAddress: string;
  /** Whether to show the founder-badge upload (true only for the founder) */
  isFounder?: boolean;
  founderBadgeUrl?: string | null;
  /** Privacy toggle — when true, no new follows can be created. */
  isPrivate?: boolean;
}

export function SettingsForm({ initial }: { initial: InitialState }) {
  const router = useRouter();
  const [walletAddress, setWalletAddress] = useState(initial.walletAddress);
  const [bitcoinAddress, setBitcoinAddress] = useState(initial.bitcoinAddress);
  const [ethereumAddress, setEthereumAddress] = useState(initial.ethereumAddress);
  const [dogecoinAddress, setDogecoinAddress] = useState(initial.dogecoinAddress);
  const [founderBadgeUrl, setFounderBadgeUrl] = useState<string | null>(
    initial.founderBadgeUrl ?? null
  );
  const [uploadingFounderBadge, setUploadingFounderBadge] = useState(false);
  const founderBadgeRef = useRef<HTMLInputElement>(null);
  const [isPrivate, setIsPrivate] = useState<boolean>(!!initial.isPrivate);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Privacy toggle persists immediately so the visible UI state matches
   * the persisted value without waiting for a Save click.
   */
  async function persistPrivacy(next: boolean) {
    setIsPrivate(next); // optimistic
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isPrivate: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setIsPrivate(!next); // rollback
      setError("Couldn't update privacy. Try again.");
    }
  }

  async function handleFounderBadge(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingFounderBadge(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/founder-badge", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Upload failed (${res.status})`);
      }
      const { publicUrl } = await res.json();
      setFounderBadgeUrl(publicUrl);
      // Persist immediately
      await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ founderBadgeUrl: publicUrl }),
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploadingFounderBadge(false);
    }
  }

  const canSave = !saving;

  async function save() {
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      // Profile fields (username / displayName / bio / website /
      // avatar / banner) live on the dedicated Edit Profile page now —
      // this Save handler only persists wallets that show below the
      // Founder Badge section. Privacy + email + founder-badge upload
      // each persist on their own (immediately on toggle / upload).
      const payload: Record<string, unknown> = {
        walletAddress: walletAddress.trim(),
        bitcoinAddress: bitcoinAddress.trim(),
        ethereumAddress: ethereumAddress.trim().toLowerCase(),
        dogecoinAddress: dogecoinAddress.trim(),
      };
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Save failed");
      }
      setSaved(true);
      setTimeout(() => {
        setSaved(false);
        router.refresh();
      }, 1200);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top-level navigation categories. Sit above Founder Badge per
          spec — profile-editing fields used to live here but they've
          been moved to the dedicated Edit Profile page. */}
      <SettingsCategoryNav />

      {/* Founder / Org badge section — shown to everyone so the gating
          disclaimer is always visible; the actual upload UI only renders
          for the founder, who already has org subscription privileges. */}
      <div className="pt-2 border-t border-ink-600">
        <Label>Founder badge</Label>
        <p className="text-xs text-ink-400 mt-1 mb-2">
          A custom square image displayed next to your gold checkmark
          wherever your name appears on Sigma.
        </p>
        {/* Org subscription gating disclaimer — points users at the
            right place to set up their badge if they don't already
            have an org running. */}
        <div className="mb-3 rounded-xl border border-ink-600 bg-ink-800/40 px-3 py-2 text-[11px] leading-relaxed text-ink-300">
          Only users with an active organization subscription can
          manage founder or organization badges. To set up or edit
          your badge,{" "}
          <a
            href="/orgs"
            className="text-white font-semibold underline underline-offset-2 hover:text-ink-200"
          >
            go to Organizations
          </a>{" "}
          and complete your organization setup.
        </div>
      </div>
      {initial.isFounder && (
        <div className="pt-2 border-t border-ink-600">
          <Label>Upload founder badge</Label>
          <p className="text-xs text-ink-400 mt-1 mb-3">
            Founder-only — uploads a custom square graphic that replaces
            the default gold checkmark on your byline.
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => founderBadgeRef.current?.click()}
              disabled={uploadingFounderBadge}
              className="relative w-16 h-16 rounded-2xl bg-ink-800 border border-ink-600 hover:border-white transition flex items-center justify-center overflow-hidden"
            >
              {founderBadgeUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={founderBadgeUrl}
                  alt="founder badge"
                  className="w-full h-full object-cover"
                />
              ) : uploadingFounderBadge ? (
                <Loader2 size={18} className="animate-spin text-ink-400" />
              ) : (
                <Camera size={18} className="text-ink-400" />
              )}
            </button>
            <div className="flex items-center gap-1.5 text-sm text-ink-300">
              <VerifiedCheck size={16} />
              <span>How your badge will appear in feeds</span>
            </div>
            <input
              ref={founderBadgeRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleFounderBadge}
            />
          </div>
        </div>
      )}

      <div className="pt-2 border-t border-ink-600">
        <Label>Wallets</Label>
        <div className="space-y-2 mt-1">
          <Input
            placeholder="Solana wallet (required)"
            value={walletAddress}
            onChange={(e) => setWalletAddress(e.target.value)}
          />
          <Input
            placeholder="Bitcoin wallet (optional)"
            value={bitcoinAddress}
            onChange={(e) => setBitcoinAddress(e.target.value)}
          />
          <Input
            placeholder="Ethereum wallet (optional)"
            value={ethereumAddress}
            onChange={(e) => setEthereumAddress(e.target.value)}
          />
          <Input
            placeholder="Dogecoin wallet (optional)"
            value={dogecoinAddress}
            onChange={(e) => setDogecoinAddress(e.target.value)}
          />
        </div>
      </div>

      {/* Privacy — single toggle that gates new follow rows. Persists
          immediately so the visible state always matches what the
          follow API will enforce. */}
      <div className="pt-2 border-t border-ink-600">
        <Label>Privacy</Label>
        <label className="mt-2 flex items-start gap-3 cursor-pointer rounded-xl border border-ink-600 bg-ink-800/40 px-3 py-3 hover:border-ink-500 transition">
          <input
            type="checkbox"
            checked={isPrivate}
            onChange={(e) => persistPrivacy(e.target.checked)}
            className="mt-0.5 accent-white"
          />
          <span className="text-sm">
            <span className="font-bold text-white">Private profile</span>
            <span className="block text-[12px] text-ink-400 mt-0.5 leading-relaxed">
              When enabled, new users can't follow you. Existing followers
              stay attached. Your posts are still public — toggling this
              only blocks new follows.
            </span>
          </span>
        </label>
      </div>

      {/* Save row — only persists wallet edits now (privacy + email +
          founder badge upload all auto-save inline). */}
      <div className="pt-4 mt-2 border-t border-ink-600 space-y-2">
        {error && (
          <div className="text-sm text-red-400 px-1">{error}</div>
        )}
        {saved && (
          <div className="text-sm text-green-400 px-1">Saved.</div>
        )}
        <div className="flex items-center gap-2">
          <Button
            onClick={save}
            disabled={!canSave}
            className="flex-1 h-11"
          >
            {saving ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 size={14} className="animate-spin" /> Saving…
              </span>
            ) : (
              "Save wallets"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] uppercase tracking-wide text-ink-300 font-bold">
      {children}
    </div>
  );
}
