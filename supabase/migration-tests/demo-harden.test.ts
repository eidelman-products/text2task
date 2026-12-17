import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync("supabase/migrations/" + file, "utf8").replaceAll("\r", "");
const baseline = read("202609040001_canonical_production_closure.sql");
const auth = read("20261214000100_homepage_demo_claim_user_check.sql");
const migration = read("20261216101728_demo_harden.sql");

function definition(sql: string, name: string) {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public." + name + "(");
  expect(start).toBeGreaterThanOrEqual(0);
  return sql.slice(start, sql.indexOf("$function$;", start));
}

describe("demo hardening", () => {
  it.each([
    "prepare_homepage_demo_claim_auth_continuation",
    "claim_homepage_demo_project", "claim_homepage_demo_project_v2",
    "prepare_homepage_demo_duplicate_override", "prepare_homepage_demo_duplicate_override_v2",
    "claim_homepage_demo_project_with_duplicate_override",
  ])("preserves the locked %s transaction and checks the actual input type", name => {
    const previous = auth.includes("FUNCTION public." + name + "(") ? auth : baseline;
    expect(definition(migration, name)).toBe(definition(previous, name)
      .replace("LANGUAGE plpgsql\n SECURITY DEFINER", "LANGUAGE plpgsql")
      .replace("LANGUAGE plpgsql\n", "LANGUAGE plpgsql SECURITY INVOKER\n")
      .replace(/if not exists \(\s+select 1\s+from auth\.users as app_user\s+where app_user.id = p_authenticated_user_id\s+\) then/,
        "if not homepage_demo_private.user_exists(p_authenticated_user_id) then")
      .replace("v_trial.input_type is distinct from 'text'", "v_trial.input_type is null or v_trial.input_type not in ('text', 'image')")
      .replace("v_task->>'source' is distinct from 'text'", "v_task->>'source' is distinct from v_trial.input_type"));
  });

  it("keeps service-only execution, private Auth lookup and closed usage records", () => {
    expect(migration).not.toMatch(/security definer|auth\.users|grant .* to (?:public|anon|authenticated)/i);
    expect(migration.match(/homepage_demo_private\.user_exists/g)).toHaveLength(5);
    const functions = [...migration.matchAll(/^GRANT EXECUTE ON FUNCTION (.+) TO service_role;$/gm)];
    expect(functions).toHaveLength(10);
    for (const [, signature] of functions) {
      expect(migration).toContain("REVOKE ALL ON FUNCTION " + signature + " FROM PUBLIC, anon, authenticated;");
    }
    expect(migration).toContain("alter table public.homepage_demo_provider_usage enable row level security");
    expect(migration).toContain("revoke all on table public.homepage_demo_provider_usage from public, anon, authenticated, service_role");
    expect(migration).toContain("attempt_id uuid unique references public.homepage_demo_admission_attempts(id) on delete set null");
    expect(migration).not.toMatch(/(?:update|insert into) public\.homepage_demo_admission_config/i);
  });

  it("checks failures and outstanding slots under the same lock before capacity", () => {
    const admission = definition(migration, "admit_homepage_demo_trial");
    const checks = ["for update of config", "failure.request_count >= v_config.challenge_failure_limit",
      "prior.ip_identity_digest = p_ip_identity_digest", "prior.review_ready_at > v_now - interval '720 hours'",
      "into v_active_global_units", "insert into public.homepage_demo_cost_buckets"];
    const offsets = checks.map(part => admission.indexOf(part));
    expect(Math.min(...offsets)).toBeGreaterThan(0);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(migration).toContain("attempt.review_ready_at <= v_now - interval '720 hours'");
  });
});

it.each([["staging", 50], ["production", 1]])("keeps the %s limits separate from schema rollout", (env, limit) => {
  const statement = readFileSync("docs/database/demo-harden-" + env + ".sql", "utf8");
  expect(statement.replace(/^--.*$/gm, "").replace(/\s+/g, " ").trim()).toBe(
    "update public.homepage_demo_admission_config set hourly_budget_units = 40, daily_budget_units = 200, " +
    "ip_hour_attempt_limit = 5, ip_day_attempt_limit = 12, ip_30_day_success_limit = " + limit +
    " where id = 1 returning id, hourly_budget_units, daily_budget_units, ip_hour_attempt_limit, " +
    "ip_day_attempt_limit, ip_30_day_success_limit, image_enabled, image_concurrency_limit;"
  );
});
