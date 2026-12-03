import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const migrations = path.join(root, "supabase", "migrations");
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");
const normalize = (sql: string) => sql.replace(/\s+/g, " ").toLowerCase();
const aclFilename = "20261203121423_restrict_public_table_grants_and_expose_customer_stories.sql";
const grants = normalize(read(migrations, aclFilename));
const ownership = normalize(read(migrations, "20261203121426_enforce_core_relationship_ownership.sql"));
const validation = normalize(read(migrations, "20261203121427_validate_core_relationship_ownership.sql"));

describe("database round migrations", () => {
  it("revokes unsafe grants on existing and future app tables", () => {
    expect(grants).toContain("revoke all privileges on all tables in schema public from anon;");
    expect(grants).toContain("revoke truncate, references, trigger, maintain on all tables in schema public from authenticated;");
    expect(grants).toContain("alter default privileges for role postgres in schema public revoke all privileges on tables from anon;");
    expect(grants).toContain("alter default privileges for role postgres in schema public revoke truncate, references, trigger, maintain on tables from authenticated;");
    expect(grants).toContain("revoke select, insert, update, delete on table public.gmail_oauth_tokens, public.billing_subscriptions, public.scan_jobs, public.scan_results, public.scan_snapshots from authenticated;");
    expect(grants).toContain("revoke update, delete on table public.project_timeline_events from authenticated;");
    expect(grants.match(/grant select on table [^;]+ to anon;/g)).toEqual([
      "grant select on table public.public_customer_stories to anon;",
    ]);
  });

  it("requires an explicit anon revoke for each new public application table", () => {
    for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql") && file >= aclFilename)) {
      const sql = normalize(read(migrations, name)).replace(/"/g, "");
      const tables = [...sql.matchAll(/\bcreate\s+(?:(?:unlogged|global|local)\s+)?table\s+(?:if not exists\s+)?((?:public\.)?[a-z_]\w*)\s*\(/g)];
      for (const [, table] of tables) {
        const nameWithoutSchema = table.replace(/^public\./, "");
        expect(sql, `${name}: ${table}`).toMatch(new RegExp(
          `\\brevoke all(?: privileges)? on (?:table )?(?:public\\.)?${nameWithoutSchema} from [^;]*\\banon\\b[^;]*;`,
        ));
      }
    }
  });

  it("checks effective dangerous table privileges and the sole anon view exception", () => {
    const guard = normalize(read(root, "supabase", "migration-tests", "db-round-role-guard.sql"));
    for (const privilege of ["select", "insert", "update", "delete", "truncate", "references", "trigger", "maintain"]) {
      expect(guard).toContain(`('anon', '${privilege}')`);
    }
    for (const privilege of ["truncate", "references", "trigger", "maintain"]) {
      expect(guard).toContain(`('authenticated', '${privilege}')`);
    }
    expect(guard).toContain("has_table_privilege(role_name, oid, privilege)");
    expect(guard).toContain("has_any_column_privilege(role_name, oid, privilege)");
    expect(guard).toContain("relkind = 'v' and relname = 'public_customer_stories' and role_name = 'anon' and privilege = 'select'");
  });

  it("projects only approved and opted-in display data with the existing sort", () => {
    expect(grants).toContain("with (security_invoker = false, security_barrier = true) as select id, display_name, role_or_business_type, feedback_text, is_featured, approved_at, created_at from public.customer_stories where public_permission = true and is_approved = true;");
    expect(grants).toContain("revoke all privileges on table public.public_customer_stories from public, anon, authenticated, service_role;");
    expect(grants).not.toContain("drop policy");

    const source = read(root, "lib", "customer-stories", "public-customer-stories.server.ts");
    expect(source).toContain('.from("public_customer_stories")');
    expect(source).toMatch(/\.select\(\s*`\s*id,\s*display_name,\s*role_or_business_type,\s*feedback_text\s*`/);
    expect(source).toMatch(/\.order\("is_featured", \{ ascending: false \}\)\s*\.order\("approved_at", \{ ascending: false \}\)\s*\.order\("created_at", \{ ascending: false \}\)/);
  });

  it("installs and validates all core ownership FKs with compatible deletes", () => {
    const relationships = [
      ["projects_client", "client_id", "clients", "set null"],
      ["tasks_client", "client_id", "clients", "set null"],
      ["tasks_project", "project_id", "projects", "set null"],
      ["task_resources_project", "project_id", "projects", "cascade"],
      ["task_resources_task", "task_id", "tasks", "cascade"],
      ["calendar_events_client", "client_id", "clients", "set null"],
      ["calendar_events_project", "project_id", "projects", "set null"],
      ["project_updates_client", "client_id", "clients", "set null"],
      ["project_updates_project", "project_id", "projects", "cascade"],
      ["project_update_items_project", "project_id", "projects", "cascade"],
      ["project_update_items_update", "project_update_id", "project_updates", "cascade"],
      ["project_update_items_target_task", "target_task_id", "tasks", "set null"],
      ["project_timeline_events_project", "project_id", "projects", "cascade"],
      ["project_timeline_events_source_item", "source_item_id", "project_update_items", "set null"],
      ["project_timeline_events_source_update", "source_update_id", "project_updates", "set null"],
      ["project_timeline_events_target_task", "target_task_id", "tasks", "set null"],
    ];
    for (const [name, column, parent, action] of relationships) {
      const deleteAction = action === "set null" ? `${action} (${column})` : action;
      expect(ownership).toContain(`add constraint ${name}_owner_fk foreign key (${column}, user_id) references public.${parent} (id, user_id) on delete ${deleteAction} not valid`);
      expect(validation).toContain(`validate constraint ${name}_owner_fk`);
    }
    for (const parent of new Set(relationships.map(([, , parent]) => parent))) {
      expect(ownership).toContain(`alter table public.${parent} add constraint ${parent}_id_user_id_key unique (id, user_id);`);
    }
    expect(ownership).not.toMatch(/\bdrop (?:constraint|trigger|policy)\b|\bgrant\b/);
  });

  it("keeps the share RPC security and performs one version write after locked content changes", () => {
    const raw = read(migrations, "20261203121429_version_share_content_changes.sql");
    const sql = normalize(raw);
    expect(sql).toContain("returns jsonb language plpgsql security definer set search_path = public, pg_temp");
    expect(sql).toContain("v_user_id uuid := auth.uid()");
    expect(sql).not.toMatch(/\b(?:grant|revoke|execute)\b/);
    expect(sql).toMatch(/from public\.projects as project .*?for update; .*?from public\.project_share_links as link .*?for update;/);
    expect(sql.match(/v_link_configuration_version \+ 1/g)).toHaveLength(1);
    expect(sql.match(/update public\.project_share_links set /g)).toHaveLength(1);
    expect(sql).toMatch(/insert into public\.share_link_updates .*?v_content_changed := true; .*?if v_settings_changed or v_content_changed then/);
    expect(sql).toMatch(/where \(existing_task\..*?\) is distinct from \(excluded\./);
    expect(sql).toMatch(/where \(existing_resource\..*?\) is distinct from \(excluded\./);
    expect(sql.match(/get diagnostics v_affected_count = row_count/g)).toHaveLength(4);
  });

  it("validates the existing storage path check in place", () => {
    expect(normalize(read(migrations, "20261203121435_validate_task_resource_storage_path.sql")).trim()).toBe(
      "alter table public.task_resources validate constraint task_resources_storage_path_owner_scope_check;",
    );
  });
});
