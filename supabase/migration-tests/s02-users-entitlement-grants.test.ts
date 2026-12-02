import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readMigration(fileName: string) {
  return readFileSync(path.join(process.cwd(), "supabase", "migrations", fileName), "utf8");
}

const anchor = readMigration("20260615222035_remote_schema.sql");
const closure = readMigration("202609040001_canonical_production_closure.sql");
const usersMigration = readMigration("20261202000100_restrict_users_entitlement_grants.sql");
const storagePathMigration = readMigration("20261202000200_check_task_resources_storage_path.sql");

describe("S02 public.users privileges", () => {
  it("revokes all table and corresponding column privileges from PUBLIC and anon", () => {
    expect(usersMigration).toMatch(
      /revoke all privileges on table public\.users from public, anon;/i,
    );
    expect(usersMigration).not.toMatch(/\bgrant\b/i);
  });

  it("revokes every baseline write privilege from authenticated and drops both write policies", () => {
    expect(usersMigration).toMatch(
      /revoke insert, update, delete, truncate, references, trigger\s+on table public\.users from authenticated;/i,
    );
    expect(usersMigration).toMatch(/drop policy "Users can insert their own row" on public\.users;/i);
    expect(usersMigration).toMatch(/drop policy "Users can update their own row" on public\.users;/i);
    expect(usersMigration).not.toMatch(/\bcreate\s+policy\b/i);
  });

  it("preserves the effective own-row read and the service-role grant", () => {
    expect(anchor).toMatch(
      /create policy "Users can view their own row" on "public"\."users" for select using \(\("auth"\."uid"\(\) = "id"\)\);/i,
    );
    expect(closure).toMatch(/alter table "public"\."users" enable row level security;/i);
    expect(closure).toMatch(
      /grant select, insert, update, delete, truncate, references, trigger on table "public"\."users" to "authenticated";/i,
    );
    expect(closure).toMatch(
      /grant select, insert, update, delete, truncate, references, trigger on table "public"\."users" to "service_role";/i,
    );
    expect(usersMigration).not.toMatch(
      /\bselect\b|\bservice_role\b|drop policy "Users can view their own row"|disable row level security/i,
    );
  });

  it.each([
    "process_creem_webhook_event",
    "reprocess_creem_webhook_event",
    "resolve_creem_webhook_review",
    "record_dashboard_visit",
    "record_successful_extraction",
  ])("keeps the existing write RPC %s service-role-only", (name) => {
    const signature = `on function "public"."${name}"(`;
    const statements = closure.split(/\r?\n/).filter((line) => line.includes(signature));
    const grants = statements.filter((line) => /^grant\b/i.test(line));

    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatch(/^grant execute .+ to "service_role";$/i);
    for (const role of ["PUBLIC", '"anon"', '"authenticated"']) {
      expect(statements).toEqual(
        expect.arrayContaining([
          expect.stringMatching(new RegExp(`^revoke all privileges .+ from ${role};$`, "i")),
        ]),
      );
    }
  });
});

describe("S01 follow-up storage path constraint", () => {
  it("adds a NOT VALID check without validating existing rows or changing access", () => {
    expect(storagePathMigration.trim()).toMatch(
      /^alter table public\.task_resources\s+add constraint task_resources_storage_path_owner_scope_check\s+check\s*\([^;]+\) not valid;$/i,
    );
    expect(storagePathMigration).not.toMatch(/\bvalidate\s+constraint\b/i);
  });

  it("allows null and enforces the owner prefix and path rules on non-null values", () => {
    expect(storagePathMigration).toMatch(
      /storage_path is null\s+or\s*\(\s*starts_with\(storage_path collate "C", user_id::text \|\| '\/'\)/i,
    );
    expect(storagePathMigration).toContain("AND strpos(storage_path, chr(92)) = 0");
    expect(storagePathMigration).toContain(
      `AND storage_path COLLATE "C" !~ '(^|/)[.]{1,2}(/|$)|//|/$'`,
    );
    expect(storagePathMigration).toContain(`AND storage_path COLLATE "C" !~* '%(2e|2f|5c)'`);
    expect(storagePathMigration).toContain(
      String.raw`AND storage_path COLLATE "C" !~ U&'[\0001-\001F\007F-\009F]'`,
    );
  });
});
