import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(`supabase/migrations/${file}`, "utf8").replaceAll("\r", "");
const original = read("202609040001_canonical_production_closure.sql");
const migration = read("20261214000100_homepage_demo_claim_user_check.sql");
const check = "homepage_demo_private.user_exists";
const functions = [
  "claim_homepage_demo_project",
  "claim_homepage_demo_project_v2",
  "prepare_homepage_demo_duplicate_override_v2",
  "claim_homepage_demo_project_with_duplicate_override_v2",
];

describe("demo claim Auth permissions", () => {
  it("keeps the privileged operation private, boolean and service-only", () => {
    expect(migration.match(/security definer/gi)).toHaveLength(1);
    expect(migration.match(/auth\.users/gi)).toHaveLength(1);
    expect(migration).toContain("revoke all on schema homepage_demo_private from public, anon, authenticated, service_role;");
    expect(migration).toContain(`create function ${check}(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (select 1 from auth.users as u where u.id = p_user_id)
$$;`);
    expect(migration).toContain(`revoke all on function ${check}(uuid) from public, anon, authenticated, service_role;`);
    expect(migration).toContain(`grant execute on function ${check}(uuid) to service_role;`);
    expect(migration).not.toMatch(/^grant .*\bto (?!service_role;)/im);
  });

  it.each(functions)("preserves %s except for the user check", name => {
    const definition = (sql: string) => {
      const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
      expect(start).toBeGreaterThan(-1);
      return sql.slice(start, sql.indexOf("$function$;", start));
    };
    expect(definition(migration)).toBe(definition(original)
      .replace("LANGUAGE plpgsql", "LANGUAGE plpgsql SECURITY INVOKER")
      .replace(/if not exists \(\s+select 1\s+from auth\.users as app_user\s+where app_user.id = p_authenticated_user_id\s+\) then/,
        `if not ${check}(p_authenticated_user_id) then`));
    expect(migration).toContain(`REVOKE ALL ON FUNCTION public.${name}(`);
    expect(migration).toContain(`GRANT EXECUTE ON FUNCTION public.${name}(`);
  });
});
