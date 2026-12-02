import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const rawSql = readFileSync(new URL("../migrations/20261202000300_atomic_ai_quota.sql", import.meta.url), "utf8");
const sql = rawSql
  .replace(/--[^\n]*/g, "")
  .replace(/\s+/g, " ")
  .trim()
  .toLowerCase();

function body(name: string) {
  const definition = sql.split(`create function public.${name}(`)[1];
  return definition.split("$$;")[0];
}

const reserve = body("reserve_ai_action");
const finish = body("finish_ai_action");
const reserveSignature = "public.reserve_ai_action(uuid, text, uuid, integer, integer, integer, integer, integer, integer)";
const finishSignature = "public.finish_ai_action(uuid, uuid, boolean, jsonb)";

function inOrder(source: string, statements: string[]) {
  let index = 0;
  for (const statement of statements) {
    const found = source.indexOf(statement, index);
    expect(found, statement).toBeGreaterThanOrEqual(index);
    index = found + statement.length;
  }
}

describe("S05 atomic AI quota migration", () => {
  it("uses the CLI migration transaction and closes both ledger tables to all API roles", () => {
    expect(rawSql).not.toMatch(/^\s*(?:begin|commit|rollback)\b[^;\r\n]*;|pg-delta:\s*transaction=false|create index concurrently/im);
    for (const table of ["ai_action_usage", "ai_action_provider_usage"]) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`);
      expect(sql).toContain(`revoke all on table public.${table} from public, anon, authenticated, service_role;`);
    }
    expect(sql).not.toMatch(/create policy|grant [^;]*\bto (public|anon|authenticated)\b/);
    expect(sql.match(/grant [^;]+;/g)).toEqual([
      `grant execute on function ${reserveSignature} to service_role;`,
      `grant execute on function ${finishSignature} to service_role;`,
    ]);
    for (const signature of [reserveSignature, finishSignature]) {
      expect(sql).toContain(`revoke all on function ${signature} from public, anon, authenticated, service_role;`);
    }
    for (const fn of [reserve, finish]) {
      expect(fn).toContain("volatile security definer set search_path = pg_catalog");
      expect(fn).not.toMatch(/\bexecute\b/);
    }
  });

  it("serializes the quota check and insert on the same user row as confirmation", () => {
    const admissionLock = "from public.users as u where u.id = p_user_id for no key update;";
    inOrder(reserve, [
      "current_setting('transaction_isolation') <> 'read committed'",
      admissionLock, "v_now := clock_timestamp();", "update public.ai_action_usage set status = 'expired'",
      "select a.status into v_status", "if v_plan = 'pro' then", "elsif v_suggestion then",
      "select v_extract_count + coalesce(sum(units), 0)", "if v_used + p_units > v_limit then",
      "insert into public.ai_action_usage", "returning id into v_id",
    ]);
    inOrder(finish, [
      "from public.users where id = p_user_id for no key update;",
      "where id = p_id and user_id = p_user_id for update;",
      "if v_usage.status = 'reserved' then",
      "if v_usage.expires_at <= v_now then",
      "elsif not p_success then v_usage.status := 'released';",
      "else v_usage.status := 'confirmed';", "update public.users set extract_count",
      "update public.users set successful_extract_count", "update public.ai_action_usage set status = v_usage.status",
    ]);
  });

  it("uses distinct lifetime and UTC day predicates and only charges successful Free billable units", () => {
    expect(reserve).toContain("case when u.plan = 'pro' or u.subscription_status = 'active'");
    expect(reserve).toContain("greatest(coalesce(u.extract_count, 0), 0)");
    expect(reserve).toContain("v_day := (v_now at time zone 'utc')::date");
    expect(reserve).toContain("v_limit := p_pro_daily_limit; select coalesce(sum(units), 0) into v_used from public.ai_action_usage where user_id = p_user_id and quota_day = v_day and status in ('reserved', 'confirmed');");
    expect(reserve).toContain("v_limit := p_free_suggestions_daily_limit; select coalesce(sum(units), 0) into v_used from public.ai_action_usage where user_id = p_user_id and quota_day = v_day and status in ('reserved', 'confirmed') and action in ('suggest_task', 'suggest_batch');");
    expect(reserve).toContain("v_limit := p_free_lifetime_limit; select v_extract_count + coalesce(sum(units), 0) into v_used from public.ai_action_usage where user_id = p_user_id and status = 'reserved' and plan = 'free' and action not in ('suggest_task', 'suggest_batch');");
    expect(reserve).not.toMatch(/v_limit := \d/);
    expect(finish).toContain("v_usage.plan = 'free' and v_usage.action not in ('suggest_task', 'suggest_batch')");
    expect(finish).toContain("v_usage.action in ('extract_text', 'extract_image') then update public.users set successful_extract_count = successful_extract_count + 1");
    expect(sql).not.toMatch(/weekly_/);
  });

  it("keeps attempt ids unique, supports expiry and records minimal usage metadata", () => {
    const table = sql.split("create table public.ai_action_usage (")[1].split("alter table")[0];
    expect(table).toContain("id uuid primary key default gen_random_uuid()");
    expect(table).toContain("user_id uuid not null references public.users (id) on delete cascade");
    expect(table).toContain("request_id uuid not null");
    expect(table).toContain("units > 0");
    expect(table).toContain("action = 'suggest_batch' or units = 1");
    expect(table).toContain("check ((status = 'reserved') = (finished_at is null))");
    expect(table).not.toMatch(/\b(message|content|input|output|email|ip)\s+\w+/);
    expect(sql).toContain("on public.ai_action_usage (user_id, action, request_id) where status in ('reserved', 'confirmed')");
    expect(reserve).toContain("status = 'reserved' and expires_at <= v_now");
    expect(reserve).toContain("v_now + p_lease_ms * interval '1 millisecond'");
    expect(finish).toContain("v_usage.status := 'expired'");
  });

  it("checks the optional UTC calendar month under the same lock and keeps the daily cap", () => {
    inOrder(reserve, [
      "v_bucket := 'pro_daily'; v_limit := p_pro_daily_limit;",
      "if v_used + p_units <= v_limit and p_pro_monthly_limit is not null then",
      "v_bucket := 'pro_monthly'; v_limit := p_pro_monthly_limit;",
      "v_month_start := date_trunc('month', v_day::timestamp)::date;",
      "quota_day >= v_month_start and quota_day < (v_month_start + interval '1 month')::date",
      "if v_used + p_units > v_limit then",
      "insert into public.ai_action_usage",
    ]);
  });

  it("stores only an ordered, idempotent set of typed provider measurements", () => {
    const table = sql.split("create table public.ai_action_provider_usage (")[1].split("alter table")[0];
    expect(table).toContain("references public.ai_action_usage (id) on delete cascade");
    expect(table).toContain("primary key (action_usage_id, call_index)");
    expect(table).toContain("cached_input_tokens >= 0 and cached_input_tokens <= input_tokens");
    expect(table).not.toMatch(/\b(jsonb|json|message|content|email|ip)\b/);
    inOrder(finish, [
      "end if; update public.ai_action_usage set status = v_usage.status, finished_at = v_now where id = p_id; end if;",
      "insert into public.ai_action_provider_usage (action_usage_id, call_index, model, input_tokens, cached_input_tokens, output_tokens)",
      "jsonb_array_elements(p_provider_calls) with ordinality",
      "jsonb_to_record(item.value) as u( model text, input_tokens bigint, cached_input_tokens bigint, output_tokens bigint )",
      "on conflict (action_usage_id, call_index) do nothing",
    ]);
  });
});
