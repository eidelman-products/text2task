import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pg_stat_statements } from "@electric-sql/pglite/contrib/pg_stat_statements";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDashboardTasksForUser } from "@/lib/tasks/load-dashboard-tasks.server";
import { demoClaimCall, legacyClaimCall, prepareDuplicate, saveDuplicate, seedDemoClaim } from "./demo-claim-fixture";

const db = new PGlite({ extensions: { pg_stat_statements, pgcrypto, uuid_ossp } });
const owner = "00000000-0000-4000-a000-000000000001";
const otherOwner = "00000000-0000-4000-a000-000000000002";
const client = "00000000-0000-4000-a000-000000000003";
const project = "00000000-0000-4000-a000-000000000004";
const otherProject = "00000000-0000-4000-a000-000000000005";
const undoOwner = "00000000-0000-4000-a000-000000000006";

// PGlite provides PostgreSQL, while the hosted auth and storage schemas normally
// exist before application migrations. Only their dependencies are bootstrapped.
const platform = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema auth;
  create schema extensions;
  create schema storage;
  create schema vault;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid stable language sql as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
  $$;
  grant usage on schema auth to authenticated, anon, service_role;
  create table storage.buckets (
    id text primary key, name text, type text, public boolean, file_size_limit bigint,
    allowed_mime_types text[], avif_autodetection boolean
  );
  create table storage.objects (bucket_id text references storage.buckets, name text, owner_id text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated;
  grant select, insert, delete on storage.objects to authenticated;
  create function storage.foldername(object_path text) returns text[] language sql immutable as $$
    select (string_to_array(object_path, '/'))[1:array_length(string_to_array(object_path, '/'), 1) - 1]
  $$;
  create publication supabase_realtime;
  alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
`;

const catalogRelationships = `
  SELECT conname::text AS name, cardinality(conkey) AS arity, convalidated AS validated
  FROM pg_constraint
  WHERE contype = 'f' AND conrelid = to_regclass($1) AND confrelid = to_regclass($2)
  ORDER BY conname
`;
type Relationship = { name: string; arity: number; validated: boolean };

const relationships = [
  ["projects", "clients", "client_id"],
  ["tasks", "clients", "client_id"],
  ["tasks", "projects", "project_id"],
  ["task_resources", "projects", "project_id"],
  ["task_resources", "tasks", "task_id"],
  ["calendar_events", "clients", "client_id"],
  ["calendar_events", "projects", "project_id"],
  ["project_updates", "clients", "client_id"],
  ["project_updates", "projects", "project_id"],
  ["project_update_items", "projects", "project_id"],
  ["project_update_items", "project_updates", "project_update_id"],
  ["project_update_items", "tasks", "target_task_id"],
  ["project_timeline_events", "projects", "project_id"],
  ["project_timeline_events", "project_update_items", "source_item_id"],
  ["project_timeline_events", "project_updates", "source_update_id"],
  ["project_timeline_events", "tasks", "target_task_id"],
];

async function asOwner<T>(run: (transaction: Transaction) => Promise<T>, userId = owner) {
  return db.transaction(async (transaction) => {
    await transaction.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    await transaction.exec("set local role authenticated");
    return run(transaction);
  });
}

async function asService<T>(run: (transaction: Transaction) => Promise<T>) {
  return db.transaction(async (transaction) => {
    await transaction.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
    await transaction.exec("set local role service_role");
    return run(transaction);
  });
}

beforeAll(async () => {
  await db.exec(platform);
  const migrations = path.join(process.cwd(), "supabase", "migrations");
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    await db.exec("reset search_path; reset row_security;");
    if (file.startsWith("20261203130510_")) {
      for (const parent of ["clients", "projects"]) {
        const { rows } = await asOwner((transaction) => transaction.query(catalogRelationships, ["public.tasks", `public.${parent}`]));
        expect(rows).toHaveLength(2);
      }
    }
    if (file === "20261214000100_homepage_demo_claim_user_check.sql") {
      await seedDemoClaim(db);
      await expect(asService(tx => tx.query(demoClaimCall))).rejects.toMatchObject({
        code: "42501", message: "permission denied for table users",
      });
    }
    const sql = readFileSync(path.join(migrations, file), "utf8");
    // The hosted Vault extension is absent from PGlite. The application migration
    // bodies and grants execute as shipped, with that managed extension already assumed.
    await db.exec(sql.replace(/^CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";\r?$/m, ""));
  }

  await db.query("insert into auth.users (id) values ($1), ($2)", [owner, otherOwner]);
  await db.query("insert into auth.users (id) values ($1)", [undoOwner]);
  await db.query("insert into public.users (id,email) values ($1,'undo@example.test')", [undoOwner]);
  await db.query("insert into public.users (id, email) values ($1, 'fixture@example.test')", [owner]);
  await db.query("insert into public.clients (id, user_id, name) values ($1, $2, 'Fixture client')", [client, owner]);
  await db.query("insert into public.projects (id, user_id, client_id, title) values ($1,$2,$3,'Fixture project'), ($4,$5,null,'Other project')", [project, owner, client, otherProject, otherOwner]);
  await db.query("insert into public.tasks (user_id, project_id, client_id, task_title, is_archived) values ($1,$2,$3,'Visible task',false), ($1,$2,$3,'Archived task',true), ($4,$5,null,'Other task',false)", [owner, project, client, otherOwner, otherProject]);
}, 45_000);

afterAll(async () => { await db.close(); });

describe("homepage demo claims with service_role", () => {
  it("binds image tasks and continuation to a single claim, including duplicate override", async () => {
    await asService(async tx => {
      await tx.exec(`
        savepoint text_fixture;
        update public.homepage_demo_trials set input_type='image';
        update public.homepage_demo_drafts set engine_version='image-extraction-v1';
        update public.homepage_demo_claims set auth_continuation_token_hash=null,
          auth_continuation_started_at=null, auth_continuation_expires_at=null;
      `);
      expect((await tx.query(`select * from public.prepare_homepage_demo_claim_auth_continuation(
        repeat('a',64), null, repeat('d',64), 3600)`)).rows)
        .toMatchObject([{ outcome: "continuation_prepared", set_cookie: true }]);
      expect((await tx.query(demoClaimCall)).rows).toMatchObject([{ outcome: "draft_unavailable" }]);
      await tx.exec(`
        update public.homepage_demo_drafts
          set normalized_result=replace(normalized_result::text, '"source": "text"', '"source": "image"')::jsonb;
        savepoint pending_image;
      `);
      const continuationOnly = demoClaimCall.replace("repeat('a',64)", "null");
      await tx.exec(`update public.homepage_demo_claims
        set auth_continuation_started_at=now()-interval '2 hours',
            auth_continuation_expires_at=now()-interval '1 hour'`);
      expect((await tx.query(continuationOnly)).rows).toMatchObject([{ outcome: "expired" }]);
      await tx.exec("rollback to savepoint pending_image");
      const legacyPrepare = prepareDuplicate.replace("_v2(", "(").replace("null, repeat('d',64)", "repeat('a',64)");
      const legacySave = saveDuplicate.replace("_v2(", "(").replace("null, repeat('d',64)", "repeat('a',64)");
      expect((await tx.query(legacyPrepare)).rows).toMatchObject([{ outcome: "authority_prepared" }]);
      expect((await tx.query(legacySave)).rows).toMatchObject([{ outcome: "saved" }]);
      await tx.exec("rollback to savepoint pending_image");
      expect((await tx.query(continuationOnly.replace("repeat('d',64)", "repeat('9',64)"))).rows)
        .toMatchObject([{ outcome: "invalid_claim" }]);
      expect((await tx.query(saveDuplicate)).rows).toMatchObject([{ outcome: "duplicate_authority_unavailable" }]);
      expect((await tx.query(prepareDuplicate)).rows).toMatchObject([{ outcome: "authority_prepared" }]);
      expect((await tx.query(saveDuplicate)).rows).toMatchObject([{ outcome: "saved" }]);
      await tx.exec("rollback to savepoint pending_image");
      expect((await tx.query(continuationOnly)).rows).toMatchObject([{ outcome: "saved", created: true }]);
      expect((await tx.query(continuationOnly)).rows).toMatchObject([{ outcome: "already_claimed", created: false }]);
      expect((await tx.query(legacyClaimCall, [otherOwner])).rows).toMatchObject([{ outcome: "invalid_claim" }]);
      expect((await tx.query(`select status, auth_continuation_consumed_at is not null as consumed
        from public.homepage_demo_claims`)).rows).toEqual([{ status: "claimed", consumed: true }]);
      await tx.exec("rollback to savepoint text_fixture");
    });
  });

  it("reserves in-flight IP slots, releases failures and counts only rolling cross-input successes", async () => {
    await asService(async tx => {
      await tx.exec(`savepoint demo;
        insert into public.homepage_demo_admission_config
          (admission_enabled,text_enabled,image_enabled,image_concurrency_limit,ip_30_day_success_limit)
        values (true,true,true,1,1)`);
      const admit = async (key: string, input = "text", ip = "9") =>
        (await tx.query<{ decision: string; attempt_id: string }>(`select * from public.admit_homepage_demo_trial(
          repeat($1,64),repeat($1,64),repeat($1,64),'v1:'||repeat($3,64),repeat($1,64),repeat($1,64),$2)`,
          [key, input, ip])).rows[0];
      const first = await admit("1");
      expect(first.decision).toBe("admitted");
      expect((await admit("2","image")).decision).toBe("trial_already_used");
      await tx.query("select * from public.fail_homepage_demo_processing($1,repeat('1',64),'fixture_failure')", [first.attempt_id]);
      const image = await admit("3","image");
      expect(image.decision).toBe("admitted");
      await tx.query("select * from public.start_homepage_demo_processing($1,repeat('3',64))", [image.attempt_id]);
      expect((await admit("4")).decision).toBe("trial_already_used");
      await tx.query(`insert into public.homepage_demo_provider_usage
        (attempt_id,input_type,model,input_tokens,cached_input_tokens,output_tokens)
        values ($1,'image','gpt-6.1-terra',1000,200,100)`, [image.attempt_id]);
      await tx.query(`select * from public.complete_homepage_demo_processing($1,repeat('3',64),
        '{"tasks":[]}', 'homepage-demo-draft-v1','image-extraction-v1')`, [image.attempt_id]);
      expect((await admit("3","image")).decision).toBe("review_ready");
      await tx.query(`update public.homepage_demo_admission_attempts set
        created_at=now()-interval '31 days', retention_expires_at=now()-interval '28 days',
        provider_call_started_at=now()-interval '30 days', provider_call_completed_at=now()-interval '30 days',
        review_ready_at=now()-interval '719 hours' where id=$1`, [image.attempt_id]);
      await tx.query("select * from public.purge_homepage_demo_retention()");
      expect((await admit("5")).decision).toBe("trial_already_used");
      await tx.exec("savepoint higher_limit; update public.homepage_demo_admission_config set ip_30_day_success_limit=50");
      expect((await admit("6")).decision).toBe("admitted");
      await tx.exec("rollback to savepoint higher_limit");
      await tx.query("update public.homepage_demo_admission_attempts set review_ready_at=now()-interval '720 hours' where id=$1", [image.attempt_id]);
      expect((await admit("6")).decision).toBe("admitted");
      await tx.exec("reset role");
      expect((await tx.query("select estimated_cost_usd::text as cost from public.homepage_demo_provider_usage")).rows)
        .toEqual([{ cost: "0.00131000" }]);
      await tx.exec("rollback to savepoint demo");
    });
  });

  it("blocks a solved challenge after five failures and scopes it to the IP and hour", async () => {
    await asService(async tx => {
      await tx.exec(`savepoint failure_limit;
        insert into public.homepage_demo_admission_config (admission_enabled,text_enabled,ip_30_day_success_limit)
        values (true,true,50)`);
      const admit = (key: string) => tx.query(`select decision from public.admit_homepage_demo_trial(
        repeat($1,64),repeat($1,64),repeat($1,64),'v1:'||repeat('a',64),repeat($1,64),repeat($1,64),'text')`, [key]);
      for (let i = 1; i <= 5; i++) {
        expect((await tx.query("select blocked from public.record_homepage_demo_challenge_failure('v1:'||repeat('a',64))")).rows)
          .toEqual([{ blocked: i === 5 }]);
      }
      expect((await admit("7")).rows).toEqual([{ decision: "rate_limited" }]);
      await tx.exec("update public.homepage_demo_rate_limit_buckets set window_start=window_start-interval '1 hour' where action='challenge_failure'");
      expect((await admit("8")).rows).toEqual([{ decision: "admitted" }]);
      await tx.exec("rollback to savepoint failure_limit");
    });
  });

  it("saves the same pre-migration claim once and consumes its continuation", async () => {
    // Exercise each alternative on the exact same pending claim without
    // consuming it before the normal save below.
    await asService(async tx => {
      await tx.exec("savepoint pending_claim");
      expect((await tx.query(legacyClaimCall, [randomUUID()])).rows).toMatchObject([{ outcome: "invalid_claim" }]);
      expect((await tx.query(legacyClaimCall, [owner])).rows).toMatchObject([{ outcome: "saved" }]);
      await tx.exec("rollback to savepoint pending_claim");
      expect((await tx.query(saveDuplicate)).rows).toMatchObject([{ outcome: "duplicate_authority_unavailable" }]);
      expect((await tx.query(prepareDuplicate)).rows).toMatchObject([{ outcome: "authority_prepared" }]);
      expect((await tx.query(saveDuplicate)).rows).toMatchObject([{ outcome: "saved" }]);
      await tx.exec("rollback to savepoint pending_claim");
    });
    const save = () => asService(tx => tx.query(demoClaimCall));
    expect((await save()).rows).toMatchObject([{ outcome: "saved", created: true }]);
    expect((await save()).rows).toMatchObject([{ outcome: "already_claimed", created: false }]);
    expect((await asService(tx => tx.query(legacyClaimCall, [otherOwner]))).rows)
      .toMatchObject([{ outcome: "invalid_claim" }]);
    expect((await db.query(`
      select c.status, c.auth_continuation_consumed_at is not null as consumed,
             i.status as import_status, p.deadline_date::text as due,
             count(t.id)::int as tasks, count(t.deadline_date)::int as dated_tasks,
             (min(t.deadline_date) at time zone 'UTC')::date::text as task_due
      from public.homepage_demo_claims c
      join public.project_import_attempts i on i.idempotency_key = c.import_idempotency_key
      join public.projects p on p.id = c.saved_project_id
      join public.tasks t on t.project_id = p.id
      where c.claim_token_hash = repeat('a',64)
      group by c.id, i.id, p.id`)).rows).toEqual([{
        status: "claimed", consumed: true, import_status: "committed",
        due: "2026-12-18", tasks: 5, dated_tasks: 1, task_due: "2026-12-16",
      }]);
  });

  it("limits the existence check to the service role without direct Auth access", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await db.query(`
        select has_schema_privilege($1, 'homepage_demo_private', 'usage') as usage,
               has_function_privilege($1, 'homepage_demo_private.user_exists(uuid)', 'execute') as execute,
               has_column_privilege($1, 'auth.users', 'id', 'select') as direct`, [role])).rows)
        .toEqual([{ usage: role === "service_role", execute: role === "service_role", direct: false }]);
    }
    await asService(async tx => {
      const { rows } = await tx.query(`
        select p.proname, p.prosecdef,
               has_function_privilege('service_role',p.oid,'execute') as service,
               has_function_privilege('authenticated',p.oid,'execute') as signed_in,
               has_function_privilege('anon',p.oid,'execute') as anon
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
          ('claim_homepage_demo_project','claim_homepage_demo_project_v2',
           'prepare_homepage_demo_duplicate_override_v2','claim_homepage_demo_project_with_duplicate_override_v2')`);
      expect(rows).toHaveLength(4);
      for (const row of rows) {
        expect(row).toMatchObject({ prosecdef: false, service: true, signed_in: false, anon: false });
      }
      expect((await tx.query(`
        select current_user as actor, homepage_demo_private.user_exists($1) as known,
               homepage_demo_private.user_exists($2) as missing`, [owner, randomUUID()])).rows)
        .toEqual([{ actor: "service_role", known: true, missing: false }]);
    });
  });
});

describe("atomic client update Undo", () => {
  it.each(["none", "project", "task", "expired"] as const)("restores only a current and unchanged batch (%s)", async (laterEdit) => {
    const projectId = randomUUID();
    const updateId = randomUUID();
    const attemptId = randomUUID();
    const budgetItemId = randomUUID();
    const taskItemId = randomUUID();
    const oldBudget = { amount: "650 USD", amount_value: 650, currency_code: "USD" };
    const budget = { amount: "785 USD", amount_value: 785, currency_code: "USD" };
    await db.query("insert into public.projects (id,user_id,title,amount,amount_value,currency_code) values ($1,$2,'Undo fixture','650 USD',650,'USD')",
      [projectId, undoOwner]);
    await db.query("update public.projects set raw_input='fixture source message', summary='fixture private summary' where id=$1", [projectId]);
    const { rows: [task] } = await db.query<{ id: number }>(
      "insert into public.tasks (user_id,project_id,task_title) values ($1,$2,'Fixture deliverable') returning id", [undoOwner, projectId]);
    await db.query("insert into public.project_updates (id,user_id,project_id,source_type,raw_input,status,apply_attempt_id,apply_started_at) values ($1,$2,$3,'text','Fixture','applying',$4,now())",
      [updateId, undoOwner, projectId, attemptId]);
    await db.query(`insert into public.project_update_items
      (id,project_update_id,user_id,project_id,target_task_id,type,title,old_value,new_value)
      values ($1,$2,$3,$4,null,'budget_change','Budget',$5,$6), ($7,$2,$3,$4,$8,'update_subtask','Task status','{"status":"New"}','{"status":"Done"}')`,
      [budgetItemId, updateId, undoOwner, projectId, JSON.stringify(oldBudget), JSON.stringify(budget), taskItemId, task.id]);
    const payload = [
      { itemId: budgetItemId, itemType: "budget_change", newValue: budget,
        mutation: { kind: "project_field", updates: budget }, event: { eventType: "budget_updated", title: "Budget updated" } },
      { itemId: taskItemId, itemType: "update_subtask", newValue: { status: "Done" },
        mutation: { kind: "update_subtask", taskId: task.id, updates: { status: "Done" } },
        event: { eventType: "subtask_updated", title: "Task completed" } },
    ];
    const apply = await asService(async tx => {
      const claimsSql = "select current_setting('request.jwt.claim.sub',true), current_setting('request.jwt.claims',true) as claims";
      const before = await tx.query(claimsSql);
      const result = await tx.query<{ result: { undoAvailable: boolean } }>(
        "select public.apply_project_update_with_undo($1,$2,$3,$4::uuid[],'{}','[]',$5) as result",
        [undoOwner, updateId, attemptId, [budgetItemId, taskItemId], JSON.stringify(payload)],
      );
      expect((await tx.query(claimsSql)).rows).toEqual(before.rows);
      return result;
    });
    expect(apply.rows[0].result.undoAvailable).toBe(true);
    const { rows: [snapshot] } = await db.query<{ data: string; window_days: number }>(
      "select to_jsonb(b)::text as data, extract(day from b.expires_at-u.applied_at)::int as window_days from text2task_private.project_update_undo_batches b join public.project_updates u on u.id=b.update_id where b.update_id=$1",
      [updateId],
    );
    expect(snapshot.window_days).toBe(7);
    expect(snapshot.data).not.toMatch(/fixture (?:source message|private summary)|raw_input|"summary"/);
    const undo = (actor = undoOwner) => asService(tx => tx.query<{ result: { status: string } }>(
      "select public.undo_project_update($1,$2) as result", [actor, updateId])).then(result => result.rows[0].result.status);
    await expect(undo(otherOwner)).resolves.toBe("not_found");
    if (laterEdit === "project") {
      await db.query("update public.projects set title = 'Later edit' where id = $1", [projectId]);
    }
    if (laterEdit === "task") {
      await db.query("update public.tasks set task_title = 'Later edit' where id = $1", [task.id]);
    }
    if (laterEdit === "expired") {
      await db.query("update text2task_private.project_update_undo_batches set expires_at=now()-interval '1 second' where update_id=$1", [updateId]);
    }
    await expect(undo()).resolves.toBe(laterEdit === "none" ? "undone" : laterEdit === "expired" ? "expired" : laterEdit + "_changed");
    if (laterEdit === "none") {
      await expect(undo()).resolves.toBe("undone");
      const { rows } = await db.query(
        "select event_title from public.project_timeline_events where source_update_id=$1 and event_title='Client update undone'", [updateId]);
      expect(rows).toHaveLength(1);
    }
    const result = await db.query(
      "select p.status as project_status, p.amount, t.status as task_status from public.projects p join public.tasks t on t.project_id = p.id where p.id = $1",
      [projectId],
    );
    expect(result.rows).toEqual([laterEdit === "none"
      ? { project_status: "New", amount: "650 USD", task_status: "New" }
      : { project_status: "In Progress", amount: "785 USD", task_status: "Done" }]);
  });

  it("gives only the service role execution and keeps snapshots closed", async () => {
    const result = await db.query(`select role,
      has_function_privilege(role, 'public.undo_project_update(uuid,uuid)', 'execute') as can_undo,
      has_function_privilege(role, 'public.apply_project_update_with_undo(uuid,uuid,uuid,uuid[],uuid[],jsonb,jsonb)', 'execute') as can_apply,
      has_schema_privilege(role, 'text2task_private', 'usage') as can_use,
      has_table_privilege(role, 'text2task_private.project_update_undo_batches', 'select') as can_read
      from unnest(array['anon', 'authenticated', 'service_role']) role order by role`);
    expect(result.rows).toEqual([
      { role: "anon", can_undo: false, can_apply: false, can_use: false, can_read: false },
      { role: "authenticated", can_undo: false, can_apply: false, can_use: false, can_read: false },
      { role: "service_role", can_undo: true, can_apply: true, can_use: false, can_read: false },
    ]);
  });
});

it("backfills only active Not started projects with an active progressed task", async () => {
  const ids = Array.from({ length: 5 }, () => randomUUID());
  await db.query(`insert into public.projects (id, user_id, status, is_archived) values
    ($1,$6,'Not started',false), ($2,$6,'New',false), ($3,$6,'New',true), ($4,$6,'Waiting on client',false), ($5,$6,'Done',false)`,
    [...ids, undoOwner]);
  await db.query(`insert into public.tasks (user_id, project_id, status, is_archived) values
    ($6,$1,'Done',false), ($6,$2,'Done',true), ($6,$3,'Working',false), ($6,$4,'Done',false), ($6,$5,'Done',false)`,
    [...ids, undoOwner]);
  const migration = readFileSync(path.join(process.cwd(), "supabase/migrations/20261208175624_backfill_active_project_status.sql"), "utf8");
  await db.exec(migration);
  await db.exec(migration);
  const { rows } = await db.query("select status from public.projects where id=any($1::uuid[]) order by array_position($1::uuid[], id)", [ids]);
  expect(rows).toEqual([{ status: "In Progress" }, { status: "New" }, { status: "New" },
    { status: "Waiting on client" }, { status: "Done" }]);
});

describe("authenticated access after the ownership correction", () => {
  it("retains exactly one validated composite foreign key with each original embed name", async () => {
    await asOwner(async (transaction) => {
      for (const [child, parent, column] of relationships) {
        const { rows } = await transaction.query<Relationship>(catalogRelationships, [`public.${child}`, `public.${parent}`]);
        expect(rows).toEqual([{ name: `${child}_${column}_fkey`, arity: 2, validated: true }]);
      }
    });
  });

  it("loads dashboard, tasks and project views through the actual loader as authenticated", async () => {
    await asOwner(async (transaction) => {
      // Route the loader's real Supabase client queries to SQL. The first test
      // independently checks the catalog that PostgREST uses to resolve embeds.
      const dashboard = createClient("https://fixture.example.test", "fixture-publishable-key", {
        auth: { persistSession: false },
        global: { fetch: async (input) => {
          const url = new URL(input instanceof Request ? input.url : input);
          expect(url.pathname).toBe("/rest/v1/tasks");
          expect(url.searchParams.get("select")).toMatch(/clients\(.*\),projects\(/);
          expect(url.searchParams.get("user_id")).toBe(`eq.${owner}`);
          const filterByProject = url.searchParams.get("project_id") === `eq.${project}`;
          const hideDeleted = url.searchParams.get("deleted_at") === "is.null";
          const active = url.searchParams.has("or");
          const archived = url.searchParams.get("is_archived") === "eq.true";
          const { rows } = await transaction.query(`
            select t.*, row_to_json(c) as clients, row_to_json(p) as projects
            from public.tasks t
            left join public.clients c on c.id = t.client_id and c.user_id = t.user_id
            left join public.projects p on p.id = t.project_id and p.user_id = t.user_id
            where t.user_id = $1 and (not $2 or t.project_id = $3)
              and (not $4 or t.deleted_at is null)
              and (not $5 or t.is_archived is not true)
              and (not $6 or t.is_archived is true)
            order by t.created_at desc, t.id desc limit $7 offset $8`, [
              owner, filterByProject, project, hideDeleted, active, archived,
              Number(url.searchParams.get("limit") ?? 500), Number(url.searchParams.get("offset") ?? 0),
            ]);
          return Response.json(rows);
        } },
      });

      await expect(loadDashboardTasksForUser({ supabase: dashboard, userId: owner, view: "active" })).resolves.toEqual([
        expect.objectContaining({ task_title: "Visible task", client: expect.objectContaining({ id: client }), project: expect.objectContaining({ id: project }) }),
      ]);
      await expect(loadDashboardTasksForUser({ supabase: dashboard, userId: owner, view: "all" })).resolves.toHaveLength(2);
      await expect(loadDashboardTasksForUser({ supabase: dashboard, userId: owner, view: "stats" })).resolves.toHaveLength(2);
      await expect(loadDashboardTasksForUser({ supabase: dashboard, userId: owner, view: "archived", projectId: project })).resolves.toEqual([
        expect.objectContaining({ task_title: "Archived task" }),
      ]);
      expect((await transaction.query("select title from public.projects where id = $1", [otherProject])).rows).toEqual([]);
    });
  });

  it("loads calendar relationships and Free billing data under owner RLS", async () => {
    await asOwner(async (transaction) => {
      await transaction.query("insert into public.calendar_events (user_id, project_id, title, event_date) values ($1,$2,'Fixture event','2026-12-03')", [owner, project]);
      const result = await transaction.query(`
        select e.title, p.title as project, c.name as client
        from public.calendar_events e join public.projects p on p.id = e.project_id and p.user_id = e.user_id
        join public.clients c on c.id = e.client_id and c.user_id = e.user_id where e.user_id = auth.uid()`);
      expect(result.rows).toEqual([{ title: "Fixture event", project: "Fixture project", client: "Fixture client" }]);
      const billing = await transaction.query("select plan, subscription_status, pro_current_period_end, cancel_at_period_end from public.users where id = auth.uid()");
      expect(billing.rows).toEqual([{ plan: "free", subscription_status: "free", pro_current_period_end: null, cancel_at_period_end: false }]);
    });
  });

  it("creates and reads a share draft through the authenticated RPC", async () => {
    await asOwner(async (transaction) => {
      const result = await transaction.query("select public.create_share_link_draft($1, $2) as draft", [project, "a".repeat(24)]);
      expect(result.rows).toEqual([{ draft: expect.objectContaining({ state: "draft" }) }]);
      expect((await transaction.query("select state from public.project_share_links where project_id = $1", [project])).rows).toEqual([{ state: "draft" }]);
    });
  });

  it("persists analyzed update items and applies them using the invoker's timeline access", async () => {
    await asOwner(async (transaction) => {
      const updateId = "00000000-0000-4000-a000-000000000006";
      const itemId = "00000000-0000-4000-a000-000000000007";
      const attemptId = "00000000-0000-4000-a000-000000000008";
      await transaction.query("insert into public.project_updates (id, user_id, project_id, client_id, raw_input, status) values ($1,$2,$3,$4,'Fixture update','analyzed')", [updateId, owner, project, client]);
      await transaction.query("insert into public.project_update_items (id, project_update_id, user_id, project_id, type, title) values ($1,$2,$3,$4,'project_note','Fixture note')", [itemId, updateId, owner, project]);
      await transaction.query("insert into public.project_timeline_events (source_update_id,user_id,project_id,event_type,event_title) values ($1,$2,$3,'ai_update_analyzed','Fixture analysis')", [updateId, owner, project]);
      await transaction.query("update public.project_updates set status = 'applying', apply_attempt_id = $1 where id = $2", [attemptId, updateId]);
      const payload = JSON.stringify([{ itemId, itemType: "project_note", mutation: { kind: "timeline_only" }, event: { eventType: "note_added", title: "Fixture applied" } }]);
      await transaction.query("select public.apply_project_update_transaction($1,$2,array[$3::uuid],array[]::uuid[],'[]'::jsonb,$4::jsonb)", [updateId, attemptId, itemId, payload]);
      expect((await transaction.query("select status from public.project_updates where id = $1", [updateId])).rows).toEqual([{ status: "applied" }]);
      expect((await transaction.query("select event_type from public.project_timeline_events where source_item_id = $1", [itemId])).rows).toEqual([{ event_type: "note_added" }]);
    });
  });

  it("compares the reviewed budget inside Apply and rolls back earlier items on a stale snapshot", async () => {
    const budgetProject = crypto.randomUUID();
    const updateId = crypto.randomUUID();
    const noteId = crypto.randomUUID();
    const budgetId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const oldBudget = { amount: "1800 USD", amount_value: 1800, currency_code: "USD" };
    const newBudget = { amount: "1950 USD", amount_value: 1950, currency_code: "USD" };
    const payload = JSON.stringify([
      { itemId: noteId, itemType: "project_note", mutation: { kind: "timeline_only" },
        event: { eventType: "note_added", title: "Reviewed note" } },
      { itemId: budgetId, itemType: "budget_change", newValue: newBudget,
        mutation: { kind: "project_field", updates: newBudget },
        event: { eventType: "budget_updated", title: "Reviewed budget" } },
    ]);

    await asOwner(async (tx) => {
      await tx.query(
        "insert into public.projects (id,user_id,client_id,title,amount,amount_value,currency_code) values ($1,$2,$3,'Budget fixture',$4,$5,$6)",
        [budgetProject, owner, client, oldBudget.amount, oldBudget.amount_value, oldBudget.currency_code]
      );
      await tx.query("insert into public.project_updates (id,user_id,project_id,client_id,raw_input,status) values ($1,$2,$3,$4,'Fixture budget','analyzed')",
        [updateId, owner, budgetProject, client]);
      await tx.query(`
        insert into public.project_update_items (id,project_update_id,user_id,project_id,type,title,old_value,new_value)
        values ($1,$2,$3,$4,'project_note','Reviewed note',null,null),
               ($5,$2,$3,$4,'budget_change','Reviewed budget',$6::jsonb,$7::jsonb)`,
        [noteId, updateId, owner, budgetProject, budgetId, JSON.stringify(oldBudget), JSON.stringify(newBudget)]);
      await tx.query("update public.project_updates set status='applying', apply_attempt_id=$1 where id=$2", [attemptId, updateId]);
      const { rows } = await tx.query(`
        select p.prosecdef as elevated,
          has_function_privilege('anon', p.oid, 'execute') as anonymous,
          has_function_privilege('authenticated', p.oid, 'execute') as owner_access
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.proname='apply_project_update_budget_transaction'`);
      expect(rows).toEqual([{ elevated: false, anonymous: false, owner_access: true }]);
    });

    await asOwner((tx) => tx.query(
      "update public.projects set amount='2100 USD', amount_value=2100 where id=$1", [budgetProject]
    ));
    const parameters = [updateId, attemptId, noteId, budgetId, payload];
    const apply = (entry: "guarded-budget" | "existing") => asOwner((tx) => tx.query(
      entry === "guarded-budget"
        ? "select public.apply_project_update_budget_transaction($1,$2,array[$3::uuid,$4::uuid],array[]::uuid[],'[]'::jsonb,$5::jsonb)"
        : "select public.apply_project_update_transaction($1,$2,array[$3::uuid,$4::uuid],array[]::uuid[],'[]'::jsonb,$5::jsonb)",
      parameters,
    ));
    await expect(apply("guarded-budget")).rejects.toMatchObject({ code: "P0001", message: "PROJECT_UPDATE_BUDGET_CHANGED" });
    await expect(apply("existing")).rejects.toMatchObject({ code: "P0001", message: "PROJECT_UPDATE_BUDGET_CHANGED" });

    await asOwner(async (tx) => {
      expect((await tx.query("select amount from public.projects where id=$1", [budgetProject])).rows).toEqual([{ amount: "2100 USD" }]);
      expect((await tx.query("select event_type from public.project_timeline_events where source_update_id=$1", [updateId])).rows).toEqual([]);
      expect((await tx.query("select status from public.project_update_items where project_update_id=$1 order by type", [updateId])).rows)
        .toEqual([{ status: "suggested" }, { status: "suggested" }]);
      await tx.query("update public.projects set amount=$1, amount_value=$2 where id=$3",
        [oldBudget.amount, oldBudget.amount_value, budgetProject]);
    });

    await apply("guarded-budget");
    await asOwner(async (tx) => {
      expect((await tx.query("select amount from public.projects where id=$1", [budgetProject])).rows).toEqual([{ amount: "1950 USD" }]);
      expect((await tx.query("select status from public.project_updates where id=$1", [updateId])).rows).toEqual([{ status: "applied" }]);
      expect((await tx.query("select event_type from public.project_timeline_events where source_update_id=$1 order by event_type", [updateId])).rows)
        .toEqual([{ event_type: "budget_updated" }, { event_type: "note_added" }]);
    });
  });

  it("promotes active owned projects from single and bulk task status changes without auto-completing them", async () => {
    await asOwner(async (tx) => {
      const projectIds = Array.from({ length: 4 }, () => crypto.randomUUID());
      const cases = [
        { initial: "New", final: "In Progress" },
        { initial: "Not started", final: "In Progress" },
        { initial: "Waiting on client", final: "Waiting on client" },
        { initial: "Done", final: "Done" },
      ];
      const taskIds: number[] = [];
      for (const [index, { initial }] of cases.entries()) {
        const id = projectIds[index];
        await tx.query("insert into public.projects (id,user_id,title,status) values ($1,auth.uid(),'Status fixture',$2)", [id, initial]);
        const { rows } = await tx.query<{ id: number }>(
          "insert into public.tasks (user_id,project_id,task_title,status) values (auth.uid(),$1,'Progress task','New') returning id",
          [id],
        );
        taskIds.push(rows[0].id);
      }
      const getStatus = async (id: string) => (await tx.query<{ status: string; completed_at: string | null }>(
        "select status, completed_at from public.projects where id=$1", [id],
      )).rows[0];
      await tx.query("select public.apply_task_bulk_status_transaction(array[$1::bigint],'In Progress')", [taskIds[0]]);
      expect(await getStatus(projectIds[0])).toEqual({ status: "In Progress", completed_at: null });
      const bulk = await tx.query("select public.apply_task_bulk_status_transaction($1::bigint[],'Done') as result", [taskIds]);
      expect(bulk.rows).toEqual([{ result: expect.objectContaining({ completedProjectIds: [] }) }]);
      for (const [index, { final }] of cases.entries()) {
        expect(await getStatus(projectIds[index])).toEqual({ status: final, completed_at: null });
      }
    });
  });

  it("promotes the project in the reviewed AI task transaction and leaves completion to the owner", async () => {
    await asOwner(async (tx) => {
      const [projectId, updateId, attemptId, itemId] = Array.from({ length: 4 }, () => crypto.randomUUID());
      await tx.query("insert into public.projects (id,user_id,title,status) values ($1,auth.uid(),'AI progress fixture','New')", [projectId]);
      const task = await tx.query<{ id: number }>(
        "insert into public.tasks (user_id,project_id,task_title,status) values (auth.uid(),$1,'Reviewed task','New') returning id", [projectId],
      );
      const taskId = task.rows[0].id;
      await tx.query("insert into public.project_updates (id,user_id,project_id,raw_input,status) values ($1,auth.uid(),$2,'Reviewed progress','analyzed')", [updateId, projectId]);
      await tx.query(`insert into public.project_update_items
        (id,project_update_id,user_id,project_id,target_task_id,type,title,new_value)
        values ($1,$2,auth.uid(),$3,$4,'update_subtask','Reviewed completion','{"status":"Done"}'::jsonb)`,
      [itemId, updateId, projectId, taskId]);
      await tx.query("update public.project_updates set status='applying',apply_attempt_id=$1 where id=$2", [attemptId, updateId]);
      const payload = JSON.stringify([{ itemId, itemType: "update_subtask",
        newValue: { status: "Done" }, mutation: { kind: "update_subtask", taskId, updates: { status: "Done" } },
        event: { eventType: "subtask_updated", title: "Reviewed completion" } }]);
      await tx.query("select public.apply_project_update_transaction($1,$2,array[$3::uuid],array[]::uuid[],'[]'::jsonb,$4::jsonb)",
        [updateId, attemptId, itemId, payload]);
      expect((await tx.query("select status from public.tasks where id=$1", [taskId])).rows).toEqual([{ status: "Done" }]);
      expect((await tx.query("select status,completed_at from public.projects where id=$1", [projectId])).rows)
        .toEqual([{ status: "In Progress", completed_at: null }]);
    });
  });

  it("uploads and deletes the storage metadata and file resource as the owner", async () => {
    await asOwner(async (transaction) => {
      const objectPath = `${owner}/fixture.pdf`;
      await transaction.query("insert into storage.objects values ('task-resources',$1)", [objectPath]);
      await transaction.query(`
        insert into public.task_resources (user_id, project_id, task_id, resource_type, storage_path)
        select user_id, project_id, id, 'file', $1 from public.tasks
        where user_id = auth.uid() and task_title = 'Visible task'`, [objectPath]);
      expect((await transaction.query("delete from storage.objects where name = $1 returning name", [objectPath])).rows).toEqual([{ name: objectPath }]);
      expect((await transaction.query("delete from public.task_resources where storage_path = $1 returning storage_path", [objectPath])).rows).toEqual([{ storage_path: objectPath }]);
    });
  });

  it("keeps access guardrails and applies the share and FK runtime checks", async () => {
    const tests = path.join(process.cwd(), "supabase", "migration-tests");
    const guard = readFileSync(path.join(tests, "db-round-role-guard.sql"), "utf8");
    expect((await db.query(guard)).rows).toEqual([]);
    // The share fixture uses the hosted legacy individual claim as well.
    await db.exec(readFileSync(path.join(tests, "db-round-share-runtime.sql"), "utf8"));
  });

  it("keeps the legacy share read compatible and versions presentation writes once", async () => {
    const shareProject = randomUUID();
    const link = randomUUID();
    await asOwner(tx =>
      tx.query("insert into public.projects (id,user_id,title) values ($1,auth.uid(),'Share presentation')", [shareProject]));
    await db.query("insert into public.project_share_links (id,user_id,project_id,public_id) values ($1,$2,$3,$4)",
      [link, owner, shareProject, link.replaceAll("-", "")]);

    const read = (actor = owner) => asOwner(tx => tx.query(
      "select public.get_share_link_management_state($1,true) as state", [shareProject]), actor);
    const defaults = { budgetVisible: false, filesVisible: true, tasksVisible: true, updatesVisible: true, ownerDisplayName: null };
    expect((await read()).rows).toMatchObject([{ state: { link: defaults } }]);
    const settings = { budgetVisible: true, filesVisible: false, tasksVisible: false, updatesVisible: false, ownerDisplayName: "Studio" };
    const save = (actor = owner) => asOwner(tx => tx.query<{ result: { configurationVersion: number } }>(
      "select public.save_share_configuration($1,$2,null,null,null) as result", [link, JSON.stringify(settings)]), actor);
    await expect(save(otherOwner)).rejects.toThrow(/SHARE_LINK_NOT_FOUND/);
    const { rows: [{ configuration_version }] } = await db.query<{ configuration_version: number }>(
      "select configuration_version from public.project_share_links where id=$1", [link]);
    expect((await save()).rows[0].result.configurationVersion).toBe(configuration_version + 1);
    expect((await save()).rows[0].result.configurationVersion).toBe(configuration_version + 1);
    expect((await read()).rows).toMatchObject([{ state: { link: settings } }]);
    const legacy = await asOwner(tx => tx.query<{ state: { link: unknown } }>(
      "select public.get_share_link_management_state($1) as state", [shareProject]));
    expect(legacy.rows[0].state.link).not.toHaveProperty("budgetVisible");
    await expect(read(otherOwner)).rejects.toThrow(/PROJECT_NOT_FOUND/);
  });

  it("deletes only the leased account after billing and Storage, retaining a content-free record", async () => {
    const id = randomUUID();
    const lease = randomUUID();
    const retryLease = randomUUID();
    const projectId = randomUUID();
    const object = `${id}/test.pdf`;
    await db.query("insert into auth.users (id) values ($1)", [id]);
    await db.query("insert into public.users (id,email) values ($1,'deletion@example.test')", [id]);
    await db.query("insert into public.projects (id,user_id,title) values ($1,$2,'Fixture workspace')", [projectId, id]);
    await db.query("insert into storage.objects (bucket_id, name, owner_id) values ('task-resources',$1,$2)", [object, id]);
    await db.query(`insert into public.ai_credit_grants
      (user_id, pack, amount, remaining, purchased_at, expires_at, creem_order_id, creem_checkout_id, status)
      values ($1,'credits_100',100,100,now(),now()+interval '1 year','deletion-order','deletion-checkout','active')`, [id]);

    await expect(asOwner((tx) => tx.query("select public.claim_account_deletion($1,$2)", [id, lease])))
      .rejects.toThrow(/permission denied/i);
    const claim = (token: string) => asService(tx => tx.query(
      "select public.claim_account_deletion($1,$2) as result", [id, token]));
    const finish = (token: string) => asService(tx => tx.query(
      "select public.finish_account_deletion($1,$2) as result", [id, token]));
    expect((await claim(lease)).rows).toEqual([{ result: {
      state: "claimed", subscriptionId: null, customerId: null, needsSubscription: false, billingConfirmed: false,
    } }]);
    expect((await claim(retryLease)).rows).toEqual([{ result: { state: "busy" } }]);
    expect((await finish(lease)).rows).toEqual([{ result: false }]);
    await asService(tx => tx.query("select public.confirm_account_deletion_billing($1,$2,null)", [id, lease]));
    expect((await asService(tx => tx.query("select * from public.list_account_deletion_objects($1,$2)", [id, lease]))).rows)
      .toEqual([{ name: object }]);
    expect((await finish(lease)).rows).toEqual([{ result: false }]);
    await asService(tx => tx.query("select public.release_account_deletion($1,$2)", [id, lease]));
    expect((await claim(retryLease)).rows[0]).toMatchObject({ result: { state: "claimed", billingConfirmed: true } });
    await expect(db.query("insert into storage.objects (bucket_id,name) values ('task-resources',$1)", [`${id}/late.pdf`]))
      .rejects.toThrow(/Account unavailable/);
    await db.query("delete from storage.objects where name = $1", [object]); // Storage API stand-in.
    expect((await finish(retryLease)).rows).toEqual([{ result: true }]);
    expect((await claim(lease)).rows).toEqual([{ result: { state: "completed" } }]);
    expect((await db.query("select id from auth.users where id=$1", [id])).rows).toEqual([]);
    expect((await db.query("select id from public.projects where id in ($1,$2)", [projectId, otherProject])).rows)
      .toEqual([{ id: otherProject }]);
    expect((await db.query("select provider_order_id, pack from text2task_private.deleted_account_credit_receipts")).rows)
      .toEqual([{ provider_order_id: "deletion-order", pack: "credits_100" }]);
    expect((await db.query("select stage from text2task_private.account_deletion_audit order by stage")).rows)
      .toEqual(["billing_confirmed", "completed", "requested", "retry_required"].map(stage => ({ stage })));
  });
});


describe("billing entitlement migration", () => {
  async function billingUser() {
    const id = randomUUID();
    await db.query("insert into auth.users (id) values ($1)", [id]);
    await db.query("insert into public.users (id, email) values ($1, $2)", [id, id + "@example.test"]);
    return id;
  }

  async function entitlement(id: string, now = new Date()) {
    const { rows: [row] } = await asService(tx => tx.query<{ value: Record<string, unknown> }>(
      "select public.resolve_billing_entitlement($1,$2) as value", [id, now.toISOString()]));
    return row.value;
  }

  async function newCheckout() {
    const id = await billingUser();
    const suffix = id.slice(0, 12);
    const { rows: [attempt] } = await asService(tx => tx.query<{
      attempt_id: string; lease_token: string; creem_request_id: string;
    }>("select * from public.claim_billing_checkout_attempt($1, 'upgrade_pro')", [id]));
    const checkout = "ch_" + suffix;
    const order = "ord_" + suffix;
    const transaction = "tran_" + suffix;
    const subscription = "sub_" + suffix;
    const customer = "cust_" + suffix;
    const origin = new Date(Date.now() - 60_000).toISOString();
    const start = new Date(Date.now() - 7200_000).toISOString();
    const end = new Date(Date.now() + 172800_000).toISOString();
    const details = {
      startedAt: origin, nextChargeAt: end, lastPaymentAmount: 1290, lastPaymentCurrency: "USD",
      transactionId: transaction, orderId: order,
    };
    await asService(tx => tx.query("select public.record_creem_checkout($1,$2,$3,$4,'test')", [
      attempt.attempt_id, attempt.lease_token, checkout, "https://checkout.creem.io/" + checkout,
    ]));
    return { id, attempt, checkout, order, transaction, subscription, customer, origin, start, end, details };
  }

  type Checkout = Awaited<ReturnType<typeof newCheckout>>;

  async function confirm(fixture: Checkout, userId = fixture.id, mode = "test") {
    const { rows: [row] } = await asService(tx => tx.query<{ value: string }>(
      "select public.finalize_creem_pro_checkout($1,$2,$3,$4,$5,$6,$7,'prod_pro',$8,$9,$9,'active',$10,$11,$12) as value",
      [userId, fixture.attempt.creem_request_id, fixture.checkout, fixture.order, fixture.transaction,
        fixture.subscription, fixture.customer, mode, fixture.origin, fixture.start, fixture.end, fixture.details]));
    return row.value;
  }

  async function signed(fixture: Checkout, action: string, status: string, drift: number, withPayment = false) {
    const timestamp = new Date(Date.parse(fixture.origin) + drift).toISOString();
    const { rows: [row] } = await asService(tx => tx.query<{ result_processing_status: string }>(
      "select * from public.process_creem_billing_event($1,$2)", [{
        p_provider_event_id: "evt_" + randomUUID(), p_event_type: status === "refunded" ? "refund.created" : "subscription." + status,
        p_provider_event_created_at: timestamp, p_provider_state_updated_at: timestamp, p_subscription_id: fixture.subscription,
        p_customer_id: fixture.customer, p_creem_request_id: fixture.attempt.creem_request_id,
        p_internal_user_id_candidate: fixture.id, p_product_id: "prod_pro", p_environment: "test",
        p_action: action, p_subscription_status: status, p_cancel_at_period_end: status === "scheduled_cancel",
        p_current_period_start: fixture.start, p_current_period_end: fixture.end,
      }, withPayment ? fixture.details : null]));
    return row.result_processing_status;
  }

  it("resolves an expired grant as Free and keeps private operations off user roles", async () => {
    const id = await billingUser();
    const expires = new Date(Date.now() + 86400_000).toISOString();
    await expect(asOwner(tx => tx.query(
      "select public.change_complimentary_pro($1,$2,'grant',$3)", [id, owner, expires],
    ), id)).rejects.toThrow(/permission denied/);
    const { rows: [grant] } = await asService(tx => tx.query<{ value: boolean }>(
      "select public.change_complimentary_pro($1,$2,'grant',$3) as value", [id, owner, expires]));
    expect(grant.value).toBe(true);
    const active = await entitlement(id);
    expect(active).toMatchObject({ source: "complimentary", plan: "pro", renewsAt: null, customerId: null });
    expect(new Date(String(active.periodEnd)).toISOString()).toMatch(/-01T00:00:00\.000Z$/);
    expect(await entitlement(id, new Date(expires))).toMatchObject({ source: "free", plan: "free", periodEnd: null });
    const { rows: [audit] } = await db.query<{ count: number }>(
      "select count(*)::int from text2task_private.complimentary_pro_audit where user_id=$1 and actor_id=$2", [id, owner]);
    expect(audit.count).toBe(1);
  });

  it("binds the durable attempt to the user and mode, then uses the verified off-calendar period for quota", async () => {
    const fixture = await newCheckout();
    expect(await confirm(fixture, await billingUser())).toBe("rejected");
    expect(await confirm(fixture, fixture.id, "prod")).toBe("rejected");
    expect(await confirm(fixture)).toBe("confirmed");
    expect(await confirm(fixture)).toBe("confirmed");
    const reset = await entitlement(fixture.id);
    expect(reset).toMatchObject({ source: "paid", mode: "test", status: "active", lastPaymentAmount: 1290, lastPaymentCurrency: "USD" });
    expect(new Date(String(reset.periodEnd)).toISOString()).toBe(fixture.end);
    expect(new Date(String(reset.renewsAt)).toISOString()).toBe(fixture.end);
    await db.query(
      "insert into public.ai_action_usage (user_id,request_id,action,plan,units,status,quota_day,reserved_at,expires_at,finished_at) " +
      "values ($1,$2,'analyze_text','pro',1,'confirmed',current_date,$3::timestamptz,$3::timestamptz + interval '1 minute',now())," +
      "($1,$4,'analyze_text','pro',1,'confirmed',current_date,$3::timestamptz - interval '1 second',$3::timestamptz + interval '1 minute',now())",
      [fixture.id, randomUUID(), fixture.start, randomUUID()],
    );
    const { rows: [usage] } = await asService(tx => tx.query<{ value: Record<string, unknown> }>(
      "select public.get_ai_usage_summary($1,30,300) as value", [fixture.id]));
    expect(usage.value).toMatchObject({ plan: "pro", used: 1, allowance: 300 });
  });

  it("retains signed lifecycle state after reordered checkout confirmations and resends", async () => {
    const fixture = await newCheckout();
    expect(await signed(fixture, "grant_pro", "paid", 1000, true)).toBe("processed");
    expect(await confirm(fixture)).toBe("confirmed");
    expect(await signed(fixture, "scheduled_cancel", "scheduled_cancel", 2000)).toBe("processed");
    expect(await confirm(fixture)).toBe("confirmed");
    expect(await entitlement(fixture.id)).toMatchObject({ status: "scheduled_cancel", willEnd: true, renewsAt: null });
    expect(await signed(fixture, "refund_downgrade", "refunded", 3000)).toBe("processed");
    expect(await confirm(fixture)).toBe("closed");
    expect(await signed(fixture, "grant_pro", "paid", 5000, true)).toBe("duplicate");
    expect(await entitlement(fixture.id)).toMatchObject({ source: "free", renewsAt: null });
  });

  describe("checkout attempt expiry", () => {
    type Claim = {
      attempt_id: string | null; creem_request_id: string | null; checkout_url: string | null; status: string;
      lease_token: string | null; should_create_checkout: boolean;
    };
    async function claim(id: string) {
      const { rows: [row] } = await asService(tx => tx.query<Claim>(
        "select * from public.claim_billing_checkout_attempt($1, 'upgrade_pro')", [id]));
      return row;
    }
    async function age(attemptId: string) {
      await db.query("update public.billing_checkout_attempts set created_at = created_at - interval '31 minutes', " +
        "expires_at = now() - interval '1 minute' where id = $1", [attemptId]);
    }
    async function attemptState(attemptId: string) {
      const { rows: [row] } = await db.query<{ status: string; closed: boolean }>(
        "select status, provider_closed_at is not null as closed from public.billing_checkout_attempts where id = $1", [attemptId]);
      return row;
    }

    it("reuses a main-style attempt within 30 minutes and replaces it with a fresh checkout after", async () => {
      const id = await billingUser();
      const first = await claim(id);
      expect(first.should_create_checkout).toBe(true);
      const url = "https://checkout.creem.io/ch_main" + id.slice(0, 8);
      const { rows: [completed] } = await asService(tx => tx.query<{ value: boolean }>(
        "select public.complete_billing_checkout_creation($1,$2,$3) as value", [first.attempt_id, first.lease_token, url]));
      expect(completed.value).toBe(true);
      expect(await claim(id)).toMatchObject({ attempt_id: first.attempt_id, status: "checkout_created", checkout_url: url, should_create_checkout: false });

      await age(first.attempt_id!);
      const fresh = await claim(id);
      expect(fresh.should_create_checkout).toBe(true);
      expect(fresh.attempt_id).not.toBe(first.attempt_id);
      expect(fresh.creem_request_id).not.toBe(first.creem_request_id);
      expect(await attemptState(first.attempt_id!)).toEqual({ status: "expired", closed: false });
    });

    it("re-leases a timed-out create without a checkout id, then replaces it after 30 minutes", async () => {
      const id = await billingUser();
      const first = await claim(id);
      expect(await claim(id)).toMatchObject({ attempt_id: first.attempt_id, status: "creating", should_create_checkout: false, lease_token: null });

      await db.query("update public.billing_checkout_attempts set lease_expires_at = now() - interval '1 second' where id = $1", [first.attempt_id]);
      const released = await claim(id);
      expect(released).toMatchObject({ attempt_id: first.attempt_id, creem_request_id: first.creem_request_id, should_create_checkout: true });
      expect(released.lease_token).not.toBe(first.lease_token);

      await age(first.attempt_id!);
      const fresh = await claim(id);
      expect(fresh.should_create_checkout).toBe(true);
      expect(fresh.attempt_id).not.toBe(first.attempt_id);
      expect(await attemptState(first.attempt_id!)).toEqual({ status: "expired", closed: false });
    });

    it("never replaces an attempt with a stored checkout id until it is reconciled and closed", async () => {
      const fixture = await newCheckout();
      await age(fixture.attempt.attempt_id);
      expect(await claim(fixture.id)).toMatchObject({
        attempt_id: fixture.attempt.attempt_id, status: "checkout_created", should_create_checkout: false,
      });
      expect(await attemptState(fixture.attempt.attempt_id)).toEqual({ status: "checkout_created", closed: false });

      const { rows: [closed] } = await asService(tx => tx.query<{ value: boolean }>(
        "select public.close_creem_checkout($1,$2,$3,'test') as value",
        [fixture.id, fixture.attempt.creem_request_id, fixture.checkout]));
      expect(closed.value).toBe(true);
      const fresh = await claim(fixture.id);
      expect(fresh.should_create_checkout).toBe(true);
      expect(fresh.attempt_id).not.toBe(fixture.attempt.attempt_id);
    });

    it("lets a verified late return finalize an attempt the TTL expired", async () => {
      const id = await billingUser();
      const first = await claim(id);
      await age(first.attempt_id!);
      await claim(id);
      const suffix = id.slice(0, 12);
      const start = new Date(Date.now() - 7200_000).toISOString();
      const end = new Date(Date.now() + 172800_000).toISOString();
      const paid = new Date(Date.now() - 60_000).toISOString();
      const { rows: [row] } = await asService(tx => tx.query<{ value: string }>(
        "select public.finalize_creem_pro_checkout($1,$2,$3,$4,$5,$6,$7,'prod_pro','test',$8,$8,'active',$9,$10,$11) as value",
        [id, first.creem_request_id, "ch_late" + suffix, "ord_late" + suffix, "tran_late" + suffix,
          "sub_late" + suffix, "cust_late" + suffix, paid, start, end, {}]));
      expect(row.value).toBe("confirmed");
    });
  });

  it("applies a preexisting refund before a late credit confirmation and grants a different purchase once", async () => {
    const id = await billingUser();
    const { rows: [refund] } = await asService(tx => tx.query<{ value: string }>(
      "select public.process_ai_credit_payment('ord_refunded',null,'tran_refunded',true) as value"));
    expect(refund.value).toBe("refund_recorded");
    async function credit(suffix: string) {
      const { rows: [result] } = await asService(tx => tx.query<{ value: string }>(
        "select public.finalize_creem_credit_checkout($1,$2,'credits_100',$3,$4,$5,now(),'test') as value",
        [id, "legacy-" + suffix, "ch_" + suffix, "ord_" + suffix, "tran_" + suffix],
      ));
      return result.value;
    }
    expect(await credit("refunded")).toBe("refunded");
    expect(await credit("refunded")).toBe("refunded");
    expect(await credit("new_credit")).toBe("active");
    expect(await credit("new_credit")).toBe("duplicate");
    const { rows: [usage] } = await asService(tx => tx.query<{ value: Record<string, unknown> }>(
      "select public.get_ai_usage_summary($1,30,300) as value", [id]));
    expect(usage.value).toMatchObject({ creditBalance: 100 });
  });
});
