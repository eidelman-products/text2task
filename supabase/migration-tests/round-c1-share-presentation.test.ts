import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve("supabase/migrations/20261209001845_round_c1_share_presentation.sql"),
  "utf8",
).replace(/\r\n/g, "\n").toLowerCase();

describe("Round C1 share presentation migration", () => {
  it("bounds owner display names and makes budget publication opt-in", () => {
    expect(sql).toContain("add column budget_visible boolean not null default false");
    expect(sql).toContain("add constraint project_share_links_owner_display_name_check");
    expect(sql).toContain("char_length(owner_display_name) <= 120 and btrim(owner_display_name) <> ''");
  });

  it("keeps existing share indexes, relationship triggers and RLS in effect", () => {
    expect(sql).not.toMatch(/\b(?:drop|disable)\s+(?:index|trigger|row level security|policy)\b/);
    expect(sql).not.toMatch(/\bdrop\s+constraint\b/);
    const grants = [...sql.matchAll(/^grant\s+[^;]+;/gm)].map(([grant]) => grant);
    expect(grants.length).toBe(4);
    expect(grants.every((grant) => / to (?:authenticated|service_role);$/.test(grant))).toBe(true);
    expect(grants.every((grant) => /^grant (?:execute on function|select \()/.test(grant))).toBe(true);
  });

  it("requires an authenticated owner for configuration and reserves view sampling for the verified public path", () => {
    expect(sql).toContain("revoke execute on function public.save_share_configuration(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, service_role;");
    expect(sql).toContain("revoke execute on function public.get_share_link_management_state(uuid, boolean) from public, anon, service_role;");
    expect(sql).toMatch(/create function public\.get_share_link_management_state[\s\S]+?security invoker\nset search_path = pg_catalog, pg_temp/);
    expect(sql).toContain("revoke execute on function public.record_client_share_view(uuid, text) from public, anon, authenticated;");
    const sampling = sql.slice(sql.indexOf("create function public.record_client_share_view"));
    for (const check of [
      "link.state = 'active'", "link.revoked_at is null", "link.expires_at > statement_timestamp()",
      "project.deleted_at is null", "session.session_digest = p_session_digest",
      "session.revoked_at is null", "session.expires_at > statement_timestamp()",
      "grant_row.share_link_id = link.id", "grant_row.revoked_at is null",
      "grant_row.expires_at > statement_timestamp()", "grant_row.granted_access_epoch = link.access_epoch",
      "grant_row.granted_pin_epoch = link.pin_epoch", "grant_row.pin_verified_at is not null",
    ]) {
      expect(sampling).toContain(check);
    }
  });
});
