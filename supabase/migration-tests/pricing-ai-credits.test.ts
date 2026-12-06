import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const migration = read("../migrations/20261205234957_pricing_ai_credits.sql");
const db = new PGlite();
const actions = ["extract_text", "extract_image", "analyze_text", "analyze_image", "analyze_share_message"];

beforeAll(async () => {
  await db.exec(read("./pricing-ai-credits-fixture.sql"));
  await db.exec(read("../migrations/20261202000300_atomic_ai_quota.sql"));
  await db.exec(migration);
});
afterAll(() => db.close());

async function user(plan = "free", used = 0) {
  const id = randomUUID();
  await db.query("INSERT INTO public.users(id, plan, extract_count) VALUES ($1, $2, $3)", [id, plan, used]);
  return id;
}

async function reserve(userId: string, action = "analyze_text", units = 1, proLimit = 300, key = randomUUID()) {
  const { rows: [row] } = await db.query<{ result: { status: string; id?: string; bucket?: string } }>(
    "SELECT public.reserve_ai_action($1, $2, $3, $4, 30, 20, 100, $5, 180000) AS result",
    [userId, action, key, units, proLimit]
  );
  return row.result;
}

async function finish(userId: string, actionId: string | undefined, success = true) {
  expect(actionId).toBeTruthy();
  const { rows: [row] } = await db.query<{ status: string }>(
    "SELECT public.finish_ai_action($1, $2, $3, '[]'::jsonb)->>'status' AS status",
    [userId, actionId, success]
  );
  return row.status;
}

async function payment(userId: string, identity: string, age = "0 months", pack = "credits_100") {
  const { rows: [row] } = await db.query<{ result: string }>(
    "SELECT public.process_ai_credit_payment($1, $2, $3, false, $4, $5, statement_timestamp() - $6::interval) AS result",
    [`ord_${identity}`, `ch_${identity}`, `tran_${identity}`, userId, pack, age]
  );
  return row.result;
}

async function refund(identity: string) {
  const { rows: [row] } = await db.query<{ result: string }>(
    "SELECT public.process_ai_credit_payment(NULL, NULL, $1, true) AS result", [`tran_${identity}`]
  );
  return row.result;
}

async function summary(userId: string, proLimit = 300) {
  const { rows: [row] } = await db.query<{ result: {
    plan: string; used: number; allowance: number; actionsLeft: number;
    creditBalance: number; resetAt: string | null; nearestExpiry: string | null;
  } }>("SELECT public.get_ai_usage_summary($1, 30, $2) AS result", [userId, proLimit]);
  return row.result;
}

async function creditFor(actionId?: string) {
  const { rows: [row] } = await db.query<{ creem_order_id: string }>(
    `SELECT g.creem_order_id FROM public.ai_credit_consumptions AS c
     JOIN public.ai_credit_grants AS g ON g.id = c.grant_id WHERE c.action_usage_id = $1`, [actionId]
  );
  return row?.creem_order_id;
}

describe("pricing credit ledger", () => {
  it("admits only one of two requests for the last included unit", async () => {
    const id = await user("free", 29);
    const results = await Promise.all([reserve(id, "extract_text"), reserve(id, "analyze_image")]);
    expect(results.map((result) => result.status).sort()).toEqual(["admitted", "limited"]);
    await finish(id, results.find((result) => result.status === "admitted")?.id);
    expect(await summary(id)).toMatchObject({ plan: "free", used: 30, actionsLeft: 0, resetAt: null });
  });

  it("uses the Free allowance then the earliest-expiring pack and releases that exact reservation", async () => {
    const id = await user("free", 29);
    await payment(id, "expired", "13 months");
    await payment(id, "new", "0 months", "credits_300");
    await payment(id, "old", "1 month");
    expect(await summary(id)).toMatchObject({ used: 29, creditBalance: 400, actionsLeft: 401 });

    const included = await reserve(id);
    expect(await creditFor(included.id)).toBeUndefined();
    expect(await finish(id, included.id)).toBe("confirmed");

    const key = randomUUID();
    const held = await reserve(id, "analyze_share_message", 1, 300, key);
    expect(await creditFor(held.id)).toBe("ord_old");
    expect(await summary(id)).toMatchObject({ used: 30, creditBalance: 399 });
    expect(await finish(id, held.id, false)).toBe("released");
    expect(await finish(id, held.id, false)).toBe("released");
    expect(await summary(id)).toMatchObject({ used: 30, creditBalance: 400 });

    const retry = await reserve(id, "analyze_share_message", 1, 300, key);
    expect(retry.id).not.toBe(held.id);
    expect(await creditFor(retry.id)).toBe("ord_old");
    expect(await finish(id, retry.id)).toBe("confirmed");
    expect(await finish(id, retry.id)).toBe("confirmed");
    expect(await summary(id)).toMatchObject({ used: 30, creditBalance: 399 });
  });

  it("makes expired holds available and ignores the expired attempt on late settlement", async () => {
    const id = await user("free", 30);
    await payment(id, "lease");
    const held = await reserve(id);
    await db.query(
      `UPDATE public.ai_action_usage SET reserved_at = now() - interval '2 minutes',
       expires_at = now() - interval '1 minute' WHERE id = $1`, [held.id]
    );
    expect(await summary(id)).toMatchObject({ creditBalance: 100, actionsLeft: 100 });
    expect(await finish(id, held.id)).toBe("expired");
    expect(await summary(id)).toMatchObject({ creditBalance: 100 });
  });

  it("counts all five Pro actions equally, uses credits after the allowance, and resets with the billing period", async () => {
    const id = await user("pro");
    await db.query(
      `INSERT INTO public.billing_subscriptions (user_id, current_period_start, current_period_end)
       VALUES ($1, now() - interval '10 days', now() + interval '20 days')`, [id]
    );
    const originalReset = (await summary(id, 5)).resetAt;
    await finish(id, (await reserve(id, "suggest_batch", 20, 5)).id);
    for (const action of actions) {
      const request = await reserve(id, action, 1, 5);
      expect(await creditFor(request.id)).toBeUndefined();
      await finish(id, request.id);
    }
    expect(await reserve(id, actions[0], 1, 5)).toMatchObject({ status: "limited", bucket: "pro_monthly" });

    await payment(id, "pro");
    const over = await reserve(id, actions[0], 1, 5);
    expect(await creditFor(over.id)).toBe("ord_pro");
    await finish(id, over.id);
    expect(await summary(id, 5)).toMatchObject({ plan: "pro", used: 5, creditBalance: 99, resetAt: originalReset });

    await db.query(
      `UPDATE public.ai_action_usage SET reserved_at = now() - interval '2 days',
       expires_at = now() - interval '2 days' + interval '3 minutes',
       quota_day = (now() AT TIME ZONE 'UTC')::date - 2 WHERE user_id = $1`, [id]
    );
    await db.query(
      `UPDATE public.billing_subscriptions SET current_period_start = now() - interval '1 day',
       current_period_end = now() + interval '29 days' WHERE user_id = $1`, [id]
    );
    expect(await summary(id, 5)).toMatchObject({ used: 0, actionsLeft: 104, creditBalance: 99 });
    expect((await summary(id, 5)).resetAt).not.toBe(originalReset);
    const next = await reserve(id, "analyze_image", 1, 5);
    expect(await creditFor(next.id)).toBeUndefined();
    await finish(id, next.id);
    expect(await summary(id, 5)).toMatchObject({ used: 1, actionsLeft: 103, creditBalance: 99 });
  });

  it("uses the verified Creem period and then the calendar fallback when billing dates are absent", async () => {
    const id = await user("pro");
    const { rows: [expected] } = await db.query<{ reset: string }>(
      `SELECT to_jsonb((date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC') #>> '{}' AS reset`
    );
    expect((await summary(id)).resetAt).toBe(expected.reset);

    await db.query("UPDATE public.users SET creem_subscription_id = 'sub_fixture' WHERE id = $1", [id]);
    const { rows: [verified] } = await db.query<{ reset: string }>(
      `INSERT INTO public.creem_webhook_events (resolved_user_id, subscription_id, processing_status, webhook_action,
       current_period_start_at, current_period_end_at) VALUES ($1, 'sub_fixture', 'processed', 'grant_pro',
       now() - interval '7 days', now() + interval '23 days')
       RETURNING to_jsonb(current_period_end_at) #>> '{}' AS reset`, [id]
    );
    expect((await summary(id)).resetAt).toBe(verified.reset);
  });

  it("leaves suggestions outside paid allowances and keeps both daily safeguards", async () => {
    const free = await user("free", 30);
    await payment(free, "suggest");
    await finish(free, (await reserve(free, "suggest_batch", 20)).id);
    expect(await reserve(free, "suggest_task")).toMatchObject({ status: "limited", bucket: "free_suggestions_daily" });
    expect(await summary(free)).toMatchObject({ used: 30, creditBalance: 100 });

    const pro = await user("pro");
    await payment(pro, "pro_suggest");
    await finish(pro, (await reserve(pro, "suggest_batch", 100)).id);
    expect(await reserve(pro)).toMatchObject({ status: "limited", bucket: "pro_daily" });
    expect(await summary(pro)).toMatchObject({ used: 0, creditBalance: 100 });
  });

  it("does not regrant duplicates, revokes the unused balance, and supports refund-first delivery", async () => {
    const id = await user("free", 30);
    expect(await payment(id, "refund")).toBe("active");
    expect(await payment(id, "refund")).toBe("duplicate");
    const used = await reserve(id, "extract_image");
    await finish(id, used.id);
    const held = await reserve(id);
    expect(await summary(id)).toMatchObject({ creditBalance: 98 });
    expect(await refund("refund")).toBe("refunded");
    expect(await finish(id, held.id, false)).toBe("released");
    expect(await refund("refund")).toBe("refunded");
    expect(await payment(id, "refund")).toBe("duplicate");
    expect(await creditFor(used.id)).toBe("ord_refund");
    expect(await summary(id)).toMatchObject({ creditBalance: 0, nearestExpiry: null });

    expect(await refund("first")).toBe("refund_recorded");
    expect(await payment(id, "first")).toBe("refunded");
    expect(await reserve(id)).toMatchObject({ status: "limited", bucket: "free_lifetime" });
  });

  it("keeps the ledger private despite permissive defaults and limits the RPCs to service role", async () => {
    for (const table of ["ai_credit_grants", "ai_credit_consumptions", "ai_credit_refund_references"]) {
      const { rows: [result] } = await db.query(
        `SELECT relrowsecurity AS rls,
         has_table_privilege('anon', oid, 'SELECT') AS anon,
         has_table_privilege('authenticated', oid, 'INSERT') AS authenticated,
         has_table_privilege('service_role', oid, 'UPDATE') AS service_role
         FROM pg_class WHERE oid = $1::regclass`, [`public.${table}`]
      );
      expect(result).toEqual({ rls: true, anon: false, authenticated: false, service_role: false });
    }
    for (const fn of ["reserve_ai_action", "finish_ai_action", "get_ai_usage_summary", "process_ai_credit_payment"]) {
      const { rows } = await db.query(
        `SELECT prosecdef AS definer, proconfig AS config,
         has_function_privilege('anon', oid, 'EXECUTE') AS anon,
         has_function_privilege('authenticated', oid, 'EXECUTE') AS authenticated,
         has_function_privilege('service_role', oid, 'EXECUTE') AS service_role
         FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = $1`, [fn]
      );
      expect(rows).toEqual([{ definer: true, config: ["search_path=pg_catalog"], anon: false, authenticated: false, service_role: true }]);
    }
  });
});
