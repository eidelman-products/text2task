import type { PGlite } from "@electric-sql/pglite";

const user = "00000000-0000-4000-a000-000000000007";
const tasks = Array.from({ length: 5 }, (_, index) => ({
  task_title: "Deliverable " + (index + 1), client_name: "Fixture", contact_name: "",
  client_email: "", client_phone: "", client_notes: "", amount: "",
  deadline_text: "", priority: "medium", source: "text", raw_input: "",
}));
const groups = [{
  client: { name: "Fixture" },
  project: {
    title: "Demo", client_name: "Fixture", status: "New", priority: "Medium",
    deadline_text: "Friday, December 18", deadline_date: "2026-12-18", source: "Homepage Demo",
  },
  tasks: tasks.map((task, index) => ({
    ...task, priority: "Medium", status: "New", subtask_order: index + 1,
    deadline_date: index === 0 ? "2026-12-16" : null, resources: [],
  })),
}];

const payload = `repeat('e',64), '${JSON.stringify(groups)}'::jsonb`;
export const demoClaimCall = `
  select * from public.claim_homepage_demo_project_v2(
    repeat('a',64), repeat('d',64), '${user}', ${payload}, true)`;

export const legacyClaimCall = `
  select * from public.claim_homepage_demo_project(repeat('a',64), $1, ${payload}, true)`;
export const prepareDuplicate = `
  select * from public.prepare_homepage_demo_duplicate_override_v2(
    null, repeat('d',64), '${user}', null, repeat('1',64), ${payload})`;
export const saveDuplicate = `
  select * from public.claim_homepage_demo_project_with_duplicate_override_v2(
    null, repeat('d',64), '${user}', repeat('1',64), ${payload})`;

export async function seedDemoClaim(db: PGlite) {
  await db.exec(`
    insert into auth.users(id) values ('${user}');
    insert into public.users(id, email) values ('${user}', 'demo@example.test');
    with trial as (
      insert into public.homepage_demo_trials
        (public_token_hash,session_token_hash,idempotency_key_hash,input_type,status,risk_state,expires_at)
      values (repeat('b',64),repeat('c',64),repeat('f',64),'text','review_ready','allowed',now()+interval '15 minutes')
      returning id
    ), draft as (
      insert into public.homepage_demo_drafts
        (trial_id,status,schema_version,engine_version,normalized_result,expires_at)
      select id,'ready','homepage-demo-draft-v1','text-extraction-v1',
             '${JSON.stringify({ tasks })}'::jsonb,now()+interval '15 minutes' from trial
      returning id,trial_id
    )
    insert into public.homepage_demo_claims
      (trial_id,draft_id,claim_token_hash,public_token_hash,session_token_hash,expires_at,import_idempotency_key,
       auth_continuation_token_hash,auth_continuation_started_at,auth_continuation_expires_at)
    select trial_id,id,repeat('a',64),repeat('b',64),repeat('c',64),now()+interval '10 minutes',gen_random_uuid(),
           repeat('d',64),now(),now()+interval '1 hour' from draft;
  `);
}
