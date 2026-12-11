import { describe, expect, it } from "vitest";
import { sharePresentation } from "@/app/components/dashboard/tasks/share-link/share-link-quick-share";
import { buildAccountProfile } from "@/lib/account/account-profile.server";
import { cleanShareOwnerName, getSavedShareOwnerName } from "./share-owner-name.server";

describe("share owner name precedence", () => {
  it("prefers the Settings business name over the remembered share name and the account name", () => {
    expect(getSavedShareOwnerName({
      business_name: "Studio North", full_name: "Alex Rivera", share_owner_display_name: "Old Share",
    })).toBe("Studio North");
  });

  it("falls back to the remembered share name when there is no business or account name", () => {
    expect(getSavedShareOwnerName({ business_name: null, share_owner_display_name: "Old Share" })).toBe("Old Share");
  });

  it("returns nothing when no metadata name exists, so the email-derived name is used", () => {
    expect(getSavedShareOwnerName({ business_name: "  " })).toBeUndefined();
  });

  it("uses the account-level name for a new link (a saved link name wins: see share-link-quick-share.test)", () => {
    expect(sharePresentation(null, "Studio North").ownerDisplayName).toBe("Studio North");
  });

  it("sanitizes with the share-name rules: trim, no control or bidi characters, at most 120", () => {
    expect(cleanShareOwnerName(" A\u0007B‮c ")).toBe("ABc");
    expect(cleanShareOwnerName("y".repeat(200))).toHaveLength(120);
    expect(cleanShareOwnerName(5)).toBeUndefined();
  });
});

describe("Settings › Account profile projection", () => {
  const base = { email: "alex.rivera@example.com", created_at: "2026-04-30T10:00:00Z", app_metadata: {}, user_metadata: {} };

  it("shows Google only when Google is the real auth provider", () => {
    expect(buildAccountProfile({ ...base, app_metadata: { provider: "google" } }).signedInWithGoogle).toBe(true);
    expect(buildAccountProfile({ ...base, app_metadata: { provider: "email", providers: ["email", "google"] } }).signedInWithGoogle).toBe(false);
    expect(buildAccountProfile(base).signedInWithGoogle).toBe(false);
  });

  it("uses the saved business name, then the name share links would use today", () => {
    expect(buildAccountProfile({ ...base, user_metadata: { business_name: "Studio", full_name: "Alex" } }).businessName).toBe("Studio");
    expect(buildAccountProfile({ ...base, user_metadata: { share_owner_display_name: "Old Share" } }).businessName).toBe("Old Share");
    expect(buildAccountProfile(base).businessName).toBe("");
  });

  it("formats member since and the account name without inventing data", () => {
    const profile = buildAccountProfile(base);
    expect(profile.memberSince).toBe("April 2026");
    expect(profile.name).toBe("alex rivera");
    expect(buildAccountProfile({ ...base, created_at: "" }).memberSince).toBeNull();
    expect(Object.keys(profile).sort()).toEqual(["businessName", "email", "memberSince", "name", "signedInWithGoogle"]);
  });
});
