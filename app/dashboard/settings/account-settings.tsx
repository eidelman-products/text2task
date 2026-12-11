"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Input } from "@/app/components/ui/primitives";
import type { AccountProfile } from "@/lib/account/account-profile";
import { useAiUsageSummary } from "@/lib/ai/use-ai-usage-summary";
import { getDashboardRoutedHref } from "@/lib/dashboard/workspace-navigation";
import { DeleteAccountCard } from "./delete-account-card";

function initialsOf(name: string) {
  const [first = "", second = ""] = name.trim().split(/\s+/);
  const letters = second ? Array.from(first)[0] + Array.from(second)[0] : Array.from(first).slice(0, 2).join("");
  return letters.toUpperCase() || "U";
}

function readSavedName(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const businessName = "businessName" in payload && typeof payload.businessName === "string" ? payload.businessName : null;
  const shareName = "shareName" in payload && typeof payload.shareName === "string" ? payload.shareName : null;
  return businessName ?? shareName ?? "";
}

export function AccountSettings({ profile }: { profile: AccountProfile }) {
  const router = useRouter();
  const [saved, setSaved] = useState(profile.businessName);
  const [businessName, setBusinessName] = useState(profile.businessName);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const dirty = businessName !== saved;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/account/business-name", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessName }),
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      const next = readSavedName(await response.json());
      if (!response.ok || next === null) throw new Error("Save failed");
      setSaved(next);
      setBusinessName(next);
      setMessage({ text: "Business name saved.", error: false });
    } catch {
      setMessage({ text: "Could not save your business name. Try again.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="tt-settings-card" aria-labelledby="settings-profile">
        <div className="tt-settings-card-head"><h2 id="settings-profile" className="tt-heading">Profile</h2></div>
        <form onSubmit={save}>
          <div className="tt-settings-card-body">
            <div className="tt-settings-identity">
              <span className="tt-settings-avatar" aria-hidden="true">{initialsOf(profile.name)}</span>
              <div>
                <strong dir="auto">{profile.name}</strong>
                {profile.memberSince && <p className="tt-settings-muted">Member since {profile.memberSince}</p>}
              </div>
            </div>
            <div className="tt-settings-fields">
              <div className="tt-settings-field">
                <span className="tt-settings-label">Email</span>
                <span className="tt-settings-value">
                  <span dir="ltr">{profile.email}</span>
                  {profile.signedInWithGoogle && <span className="tt-settings-chip">Signed in with Google</span>}
                </span>
              </div>
              <Input label="Business name" hint="Shown to clients on your share links." value={businessName}
                maxLength={120} autoComplete="organization" disabled={saving}
                onChange={event => { setBusinessName(event.target.value); setMessage(null); }} />
            </div>
            {message && <p className="tt-settings-notice" role={message.error ? "alert" : "status"}
              data-tone={message.error ? undefined : "success"}>{message.text}</p>}
          </div>
          <div className="tt-settings-card-foot" data-align="end">
            <Button variant="secondary" disabled={!dirty || saving}
              onClick={() => { setBusinessName(saved); setMessage(null); }}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!dirty}>Save changes</Button>
          </div>
        </form>
      </section>
      <PlanSummary />
      <DeleteAccountCard />
    </>
  );
}

function PlanSummary() {
  const { summary, hasLoaded } = useAiUsageSummary();
  const label = !summary ? (hasLoaded ? "Plan details unavailable" : "Loading plan…")
    : summary.source === "complimentary" ? "Pro (complimentary)" : summary.plan === "pro" ? "Pro" : "Free";
  return (
    <section className="tt-settings-card" aria-labelledby="settings-plan-summary">
      <div className="tt-settings-card-body">
        <div className="tt-settings-row">
          <div>
            <h2 id="settings-plan-summary" className="tt-heading">Plan</h2>
            <p className="tt-settings-text">{label}</p>
          </div>
          <Link href={getDashboardRoutedHref("billing")} className="tt-button tt-focus tt-settings-button-link"
            data-variant="secondary">Plan &amp; billing</Link>
        </div>
      </div>
    </section>
  );
}
