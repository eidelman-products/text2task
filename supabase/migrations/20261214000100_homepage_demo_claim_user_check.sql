-- Keep the claim mutations SECURITY INVOKER. Only the Auth existence
-- check needs owner rights. This schema is outside the Data API.
create schema homepage_demo_private;
revoke all on schema homepage_demo_private from public, anon, authenticated, service_role;

create function homepage_demo_private.user_exists(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (select 1 from auth.users as u where u.id = p_user_id)
$$;

revoke all on function homepage_demo_private.user_exists(uuid) from public, anon, authenticated, service_role;
grant usage on schema homepage_demo_private to service_role;
grant execute on function homepage_demo_private.user_exists(uuid) to service_role;

-- Preserve the existing signatures, checks, locks and transaction boundaries.

CREATE OR REPLACE FUNCTION public.claim_homepage_demo_project(p_claim_token_hash text, p_authenticated_user_id uuid, p_request_hash text, p_import_groups jsonb, p_duplicate_check_passed boolean)
 RETURNS TABLE(outcome text, saved_project_id uuid, created boolean)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz := now();
  v_claim public.homepage_demo_claims%rowtype;
  v_trial public.homepage_demo_trials%rowtype;
  v_draft public.homepage_demo_drafts%rowtype;
  v_attempt public.project_import_attempts%rowtype;
  v_effective_result jsonb;
  v_task jsonb;
  v_import_result jsonb;
  v_saved_project_id_text text;
  v_saved_project_id uuid;
  v_created boolean := false;
begin
  if p_claim_token_hash is null
    or p_claim_token_hash !~ '^[0-9a-f]{64}$'
    or p_authenticated_user_id is null
    or p_request_hash is null
    or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_import_groups is null
    or jsonb_typeof(p_import_groups) is distinct from 'array' then
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
    return;
  end if;

  if jsonb_array_length(p_import_groups) <> 1 then
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
    return;
  end if;

  if not homepage_demo_private.user_exists(p_authenticated_user_id) then
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
    return;
  end if;

  select claim.*
  into v_claim
  from public.homepage_demo_claims as claim
  where claim.claim_token_hash = p_claim_token_hash
  for update of claim;

  if not found then
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_claim.status = 'claimed' then
    if v_claim.claimed_by_user_id is distinct from p_authenticated_user_id
      or v_claim.saved_project_id is null
      or v_claim.claimed_at is null then
      return query
        select
          'invalid_claim'::text,
          null::uuid,
          false;
      return;
    end if;

    return query
      select
        'already_claimed'::text,
        v_claim.saved_project_id,
        false;
    return;
  end if;

  if v_claim.status = 'expired' then
    return query
      select
        'expired'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_claim.status <> 'pending' then
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_claim.expires_at <= v_now then
    update public.homepage_demo_claims as claim
    set status = 'expired'
    where claim.id = v_claim.id
      and claim.status = 'pending';

    return query
      select
        'expired'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_claim.trial_id is null
    or v_claim.draft_id is null then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  select trial.*
  into v_trial
  from public.homepage_demo_trials as trial
  where trial.id = v_claim.trial_id
  for update of trial;

  if not found then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  select draft.*
  into v_draft
  from public.homepage_demo_drafts as draft
  where draft.id = v_claim.draft_id
    and draft.trial_id = v_claim.trial_id
  for update of draft;

  if not found then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_trial.expires_at <= v_now
    or v_draft.expires_at <= v_now then
    update public.homepage_demo_claims as claim
    set status = 'expired'
    where claim.id = v_claim.id
      and claim.status = 'pending';

    return query
      select
        'expired'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_trial.public_token_hash is distinct from v_claim.public_token_hash
    or v_trial.session_token_hash is distinct from v_claim.session_token_hash
    or v_draft.trial_id is distinct from v_trial.id
    or v_trial.input_type is distinct from 'text'
    or v_trial.status is distinct from 'review_ready'
    or v_trial.risk_state is distinct from 'allowed'
    or v_trial.claimed_by_user_id is not null
    or v_trial.claimed_at is not null
    or v_draft.status is distinct from 'ready'
    or v_draft.claimed_by_user_id is not null
    or v_draft.claimed_at is not null
    or v_draft.normalized_result is null then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  v_effective_result := coalesce(v_draft.edited_result, v_draft.normalized_result);

  if v_effective_result is null
    or jsonb_typeof(v_effective_result) is distinct from 'object' then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  if jsonb_typeof(v_effective_result->'tasks') is distinct from 'array' then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  if jsonb_array_length(v_effective_result->'tasks') = 0 then
    return query
      select
        'draft_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  for v_task in
    select task_value
    from jsonb_array_elements(v_effective_result->'tasks') as tasks(task_value)
  loop
    if jsonb_typeof(v_task) is distinct from 'object'
      or v_task->>'source' is distinct from 'text'
      or jsonb_typeof(v_task->'client_name') is distinct from 'string'
      or jsonb_typeof(v_task->'contact_name') is distinct from 'string'
      or jsonb_typeof(v_task->'client_phone') is distinct from 'string'
      or jsonb_typeof(v_task->'client_email') is distinct from 'string'
      or jsonb_typeof(v_task->'client_notes') is distinct from 'string'
      or jsonb_typeof(v_task->'task_title') is distinct from 'string'
      or nullif(btrim(v_task->>'task_title'), '') is null
      or jsonb_typeof(v_task->'amount') is distinct from 'string'
      or jsonb_typeof(v_task->'deadline_text') is distinct from 'string'
      or v_task->>'priority' not in ('low', 'medium', 'high')
      or v_task->>'priority' is null
      or jsonb_typeof(v_task->'raw_input') is distinct from 'string' then
      return query
        select
          'draft_unavailable'::text,
          null::uuid,
          false;
      return;
    end if;
  end loop;

  -- The future server route must pass true only after its duplicate preflight
  -- has found no blocker or after an explicit trusted save-anyway decision.
  if p_duplicate_check_passed is distinct from true then
    return query
      select
        'duplicate_detected'::text,
        null::uuid,
        false;
    return;
  end if;

  -- p_request_hash and p_import_groups must be generated by the trusted
  -- server route from the locked Homepage Demo draft, never forwarded from
  -- browser-provided project/client/task payloads.
  insert into public.project_import_attempts (
    user_id,
    idempotency_key,
    request_hash,
    status,
    payload_json,
    last_seen_at
  )
  values (
    p_authenticated_user_id,
    v_claim.import_idempotency_key,
    p_request_hash,
    'started',
    p_import_groups,
    v_now
  )
  on conflict on constraint project_import_attempts_user_key_unique
  do nothing
  returning *
  into v_attempt;

  if v_attempt.id is null then
    select attempt.*
    into v_attempt
    from public.project_import_attempts as attempt
    where attempt.user_id = p_authenticated_user_id
      and attempt.idempotency_key = v_claim.import_idempotency_key
    for update of attempt;

    if not found
      or v_attempt.request_hash is distinct from p_request_hash
      or v_attempt.payload_json is distinct from p_import_groups then
      return query
        select
          'invalid_claim'::text,
          null::uuid,
          false;
      return;
    end if;
  end if;

  if v_attempt.status = 'committed' then
    if v_attempt.result_json is null
      or jsonb_typeof(v_attempt.result_json) <> 'object' then
      return query
        select
          'invalid_claim'::text,
          null::uuid,
          false;
      return;
    end if;

    v_import_result := v_attempt.result_json;
  elsif v_attempt.status = 'started'
    and v_attempt.error_code is null then
    v_import_result := public.import_projects_transaction(
      v_attempt.id,
      v_claim.import_idempotency_key,
      p_request_hash,
      p_import_groups
    );
    v_created := true;
  else
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
    return;
  end if;

  v_saved_project_id_text := nullif(
    v_import_result #>> '{createdProjects,0,id}',
    ''
  );

  if v_saved_project_id_text is null
    or v_saved_project_id_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_RESULT_INVALID';
  end if;

  v_saved_project_id := v_saved_project_id_text::uuid;

  update public.homepage_demo_claims as claim
  set
    status = 'claimed',
    claimed_by_user_id = p_authenticated_user_id,
    saved_project_id = v_saved_project_id,
    claimed_at = v_now
  where claim.id = v_claim.id
    and claim.status = 'pending'
    and claim.claimed_by_user_id is null
    and claim.saved_project_id is null
    and claim.claimed_at is null;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_CONFLICT';
  end if;

  update public.homepage_demo_trials as trial
  set
    status = 'claimed',
    claimed_by_user_id = p_authenticated_user_id,
    claimed_at = v_now
  where trial.id = v_trial.id
    and trial.status = 'review_ready'
    and trial.risk_state = 'allowed'
    and trial.claimed_by_user_id is null
    and trial.claimed_at is null;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_CONFLICT';
  end if;

  update public.homepage_demo_drafts as draft
  set
    status = 'claimed',
    claimed_by_user_id = p_authenticated_user_id,
    claimed_at = v_now
  where draft.id = v_draft.id
    and draft.trial_id = v_trial.id
    and draft.status = 'ready'
    and draft.claimed_by_user_id is null
    and draft.claimed_at is null;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_CONFLICT';
  end if;

  return query
    select
      'saved'::text,
      v_saved_project_id,
      v_created;
end;
$function$;

REVOKE ALL ON FUNCTION public.claim_homepage_demo_project(text, uuid, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_homepage_demo_project(text, uuid, text, jsonb, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_homepage_demo_project_v2(p_claim_token_hash text, p_auth_continuation_token_hash text, p_authenticated_user_id uuid, p_request_hash text, p_import_groups jsonb, p_duplicate_check_passed boolean)
 RETURNS TABLE(outcome text, saved_project_id uuid, created boolean)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_claim public.homepage_demo_claims%rowtype;
  v_trial public.homepage_demo_trials%rowtype;
  v_draft public.homepage_demo_drafts%rowtype;
  v_attempt public.project_import_attempts%rowtype;
  v_effective_result jsonb;
  v_task jsonb;
  v_import_result jsonb;
  v_saved_project_id_text text;
  v_saved_project_id uuid;
  v_created boolean := false;
  v_has_claim_authority boolean := false;
  v_has_continuation_authority boolean := false;
begin
  if (
      p_claim_token_hash is null
      and p_auth_continuation_token_hash is null
    )
    or (
      p_claim_token_hash is not null
      and p_claim_token_hash !~ '^[0-9a-f]{64}$'
    )
    or (
      p_auth_continuation_token_hash is not null
      and p_auth_continuation_token_hash !~ '^[0-9a-f]{64}$'
    ) then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if p_authenticated_user_id is null
    or p_request_hash is null
    or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_import_groups is null
    or jsonb_typeof(p_import_groups) is distinct from 'array'
    or jsonb_array_length(p_import_groups) <> 1 then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if not homepage_demo_private.user_exists(p_authenticated_user_id) then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if p_claim_token_hash is not null then
    select claim.*
    into v_claim
    from public.homepage_demo_claims as claim
    where claim.claim_token_hash = p_claim_token_hash
    for update of claim;
  else
    select claim.*
    into v_claim
    from public.homepage_demo_claims as claim
    where claim.auth_continuation_token_hash = p_auth_continuation_token_hash
    for update of claim;
  end if;

  if not found then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if v_claim.status = 'claimed' then
    if v_claim.claimed_by_user_id is distinct from p_authenticated_user_id
      or v_claim.saved_project_id is null
      or v_claim.claimed_at is null then
      return query select 'invalid_claim'::text, null::uuid, false;
      return;
    end if;

    return query
      select 'already_claimed'::text, v_claim.saved_project_id, false;
    return;
  end if;

  if v_claim.status = 'expired' then
    return query select 'expired'::text, null::uuid, false;
    return;
  end if;

  if v_claim.status <> 'pending' then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  v_has_claim_authority :=
    p_claim_token_hash is not null
    and v_claim.claim_token_hash is not distinct from p_claim_token_hash
    and v_claim.expires_at > v_now;

  v_has_continuation_authority :=
    p_auth_continuation_token_hash is not null
    and v_claim.auth_continuation_token_hash
      is not distinct from p_auth_continuation_token_hash
    and v_claim.auth_continuation_started_at is not null
    and v_claim.auth_continuation_started_at < v_claim.expires_at
    and v_claim.auth_continuation_expires_at > v_now
    and v_claim.auth_continuation_consumed_at is null;

  if not v_has_claim_authority and not v_has_continuation_authority then
    if v_claim.expires_at <= v_now then
      update public.homepage_demo_claims as claim
      set status = 'expired'
      where claim.id = v_claim.id
        and claim.status = 'pending';
    end if;

    return query select 'expired'::text, null::uuid, false;
    return;
  end if;

  if v_claim.trial_id is null
    or v_claim.draft_id is null then
    return query select 'draft_unavailable'::text, null::uuid, false;
    return;
  end if;

  select trial.*
  into v_trial
  from public.homepage_demo_trials as trial
  where trial.id = v_claim.trial_id
  for update of trial;

  if not found then
    return query select 'draft_unavailable'::text, null::uuid, false;
    return;
  end if;

  select draft.*
  into v_draft
  from public.homepage_demo_drafts as draft
  where draft.id = v_claim.draft_id
    and draft.trial_id = v_claim.trial_id
  for update of draft;

  if not found then
    return query select 'draft_unavailable'::text, null::uuid, false;
    return;
  end if;

  v_now := clock_timestamp();

  if (v_trial.expires_at <= v_now or v_draft.expires_at <= v_now)
    and not v_has_continuation_authority then
    update public.homepage_demo_claims as claim
    set status = 'expired'
    where claim.id = v_claim.id
      and claim.status = 'pending';

    return query select 'expired'::text, null::uuid, false;
    return;
  end if;

  if v_trial.public_token_hash is distinct from v_claim.public_token_hash
    or v_trial.session_token_hash is distinct from v_claim.session_token_hash
    or v_draft.trial_id is distinct from v_trial.id
    or v_trial.input_type is distinct from 'text'
    or v_trial.status is distinct from 'review_ready'
    or v_trial.risk_state is distinct from 'allowed'
    or v_trial.claimed_by_user_id is not null
    or v_trial.claimed_at is not null
    or v_draft.status is distinct from 'ready'
    or v_draft.claimed_by_user_id is not null
    or v_draft.claimed_at is not null
    or v_draft.normalized_result is null then
    return query select 'draft_unavailable'::text, null::uuid, false;
    return;
  end if;

  v_effective_result := coalesce(v_draft.edited_result, v_draft.normalized_result);

  if v_effective_result is null
    or jsonb_typeof(v_effective_result) is distinct from 'object'
    or jsonb_typeof(v_effective_result->'tasks') is distinct from 'array'
    or jsonb_array_length(v_effective_result->'tasks') = 0 then
    return query select 'draft_unavailable'::text, null::uuid, false;
    return;
  end if;

  for v_task in
    select task_value
    from jsonb_array_elements(v_effective_result->'tasks') as tasks(task_value)
  loop
    if jsonb_typeof(v_task) is distinct from 'object'
      or v_task->>'source' is distinct from 'text'
      or jsonb_typeof(v_task->'client_name') is distinct from 'string'
      or jsonb_typeof(v_task->'contact_name') is distinct from 'string'
      or jsonb_typeof(v_task->'client_phone') is distinct from 'string'
      or jsonb_typeof(v_task->'client_email') is distinct from 'string'
      or jsonb_typeof(v_task->'client_notes') is distinct from 'string'
      or jsonb_typeof(v_task->'task_title') is distinct from 'string'
      or nullif(btrim(v_task->>'task_title'), '') is null
      or jsonb_typeof(v_task->'amount') is distinct from 'string'
      or jsonb_typeof(v_task->'deadline_text') is distinct from 'string'
      or v_task->>'priority' not in ('low', 'medium', 'high')
      or v_task->>'priority' is null
      or jsonb_typeof(v_task->'raw_input') is distinct from 'string' then
      return query select 'draft_unavailable'::text, null::uuid, false;
      return;
    end if;
  end loop;

  if p_duplicate_check_passed is distinct from true then
    return query select 'duplicate_detected'::text, null::uuid, false;
    return;
  end if;

  insert into public.project_import_attempts (
    user_id,
    idempotency_key,
    request_hash,
    status,
    payload_json,
    last_seen_at
  )
  values (
    p_authenticated_user_id,
    v_claim.import_idempotency_key,
    p_request_hash,
    'started',
    p_import_groups,
    v_now
  )
  on conflict on constraint project_import_attempts_user_key_unique
  do nothing
  returning *
  into v_attempt;

  if v_attempt.id is null then
    select attempt.*
    into v_attempt
    from public.project_import_attempts as attempt
    where attempt.user_id = p_authenticated_user_id
      and attempt.idempotency_key = v_claim.import_idempotency_key
    for update of attempt;

    if not found
      or v_attempt.request_hash is distinct from p_request_hash
      or v_attempt.payload_json is distinct from p_import_groups then
      return query select 'invalid_claim'::text, null::uuid, false;
      return;
    end if;
  end if;

  if v_attempt.status = 'committed' then
    if v_attempt.result_json is null
      or jsonb_typeof(v_attempt.result_json) <> 'object' then
      return query select 'invalid_claim'::text, null::uuid, false;
      return;
    end if;

    v_import_result := v_attempt.result_json;
  elsif v_attempt.status = 'started'
    and v_attempt.error_code is null then
    v_import_result := public.import_projects_transaction(
      v_attempt.id,
      v_claim.import_idempotency_key,
      p_request_hash,
      p_import_groups
    );
    v_created := true;
  else
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  v_saved_project_id_text := nullif(
    v_import_result #>> '{createdProjects,0,id}',
    ''
  );

  if v_saved_project_id_text is null
    or v_saved_project_id_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_RESULT_INVALID';
  end if;

  v_saved_project_id := v_saved_project_id_text::uuid;

  update public.homepage_demo_claims as claim
  set
    status = 'claimed',
    claimed_by_user_id = p_authenticated_user_id,
    saved_project_id = v_saved_project_id,
    claimed_at = v_now,
    auth_continuation_consumed_at =
      case
        when claim.auth_continuation_token_hash is null then null
        else v_now
      end
  where claim.id = v_claim.id
    and claim.status = 'pending'
    and claim.claimed_by_user_id is null
    and claim.saved_project_id is null
    and claim.claimed_at is null;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_CONFLICT';
  end if;

  update public.homepage_demo_trials as trial
  set
    status = 'claimed',
    claimed_by_user_id = p_authenticated_user_id,
    claimed_at = v_now
  where trial.id = v_trial.id
    and trial.status = 'review_ready'
    and trial.risk_state = 'allowed'
    and trial.claimed_by_user_id is null
    and trial.claimed_at is null;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_CONFLICT';
  end if;

  update public.homepage_demo_drafts as draft
  set
    status = 'claimed',
    claimed_by_user_id = p_authenticated_user_id,
    claimed_at = v_now
  where draft.id = v_draft.id
    and draft.trial_id = v_trial.id
    and draft.status = 'ready'
    and draft.claimed_by_user_id is null
    and draft.claimed_at is null;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_CLAIM_SAVE_CONFLICT';
  end if;

  return query select 'saved'::text, v_saved_project_id, v_created;
end;
$function$;

REVOKE ALL ON FUNCTION public.claim_homepage_demo_project_v2(text, text, uuid, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_homepage_demo_project_v2(text, text, uuid, text, jsonb, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_homepage_demo_duplicate_override_v2(p_claim_token_hash text, p_auth_continuation_token_hash text, p_authenticated_user_id uuid, p_existing_authority_token_hash text DEFAULT NULL::text, p_candidate_authority_token_hash text DEFAULT NULL::text, p_request_hash text DEFAULT NULL::text, p_import_groups jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(outcome text, set_cookie boolean, expires_at timestamp with time zone)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_claim public.homepage_demo_claims%rowtype;
  v_trial public.homepage_demo_trials%rowtype;
  v_draft public.homepage_demo_drafts%rowtype;
  v_authority public.homepage_demo_duplicate_override_authorities%rowtype;
  v_import_groups_hash text;
  v_authority_expires_at timestamptz;
  v_effective_claim_expires_at timestamptz;
  v_has_claim_authority boolean := false;
  v_has_continuation_authority boolean := false;
begin
  if (
      p_claim_token_hash is null
      and p_auth_continuation_token_hash is null
    )
    or (
      p_claim_token_hash is not null
      and p_claim_token_hash !~ '^[0-9a-f]{64}$'
    )
    or (
      p_auth_continuation_token_hash is not null
      and p_auth_continuation_token_hash !~ '^[0-9a-f]{64}$'
    )
    or p_authenticated_user_id is null
    or (
      p_existing_authority_token_hash is not null
      and p_existing_authority_token_hash !~ '^[0-9a-f]{64}$'
    )
    or p_candidate_authority_token_hash is null
    or p_candidate_authority_token_hash !~ '^[0-9a-f]{64}$'
    or p_request_hash is null
    or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_import_groups is null
    or jsonb_typeof(p_import_groups) is distinct from 'array'
    or jsonb_array_length(p_import_groups) <> 1 then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  if not homepage_demo_private.user_exists(p_authenticated_user_id) then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  v_import_groups_hash :=
    encode(sha256(convert_to(p_import_groups::text, 'UTF8')), 'hex');

  if p_claim_token_hash is not null then
    select claim.*
    into v_claim
    from public.homepage_demo_claims as claim
    where claim.claim_token_hash = p_claim_token_hash
    for update of claim;
  else
    select claim.*
    into v_claim
    from public.homepage_demo_claims as claim
    where claim.auth_continuation_token_hash = p_auth_continuation_token_hash
    for update of claim;
  end if;

  if not found then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  if v_claim.status = 'claimed' then
    if v_claim.claimed_by_user_id is not distinct from p_authenticated_user_id
      and v_claim.saved_project_id is not null
      and v_claim.claimed_at is not null then
      return query select 'already_claimed'::text, false, null::timestamptz;
      return;
    end if;

    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  if v_claim.status = 'expired' then
    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

  if v_claim.status <> 'pending'
    or v_claim.trial_id is null
    or v_claim.draft_id is null then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  v_has_claim_authority :=
    p_claim_token_hash is not null
    and v_claim.claim_token_hash is not distinct from p_claim_token_hash
    and v_claim.expires_at > v_now;

  v_has_continuation_authority :=
    p_auth_continuation_token_hash is not null
    and v_claim.auth_continuation_token_hash
      is not distinct from p_auth_continuation_token_hash
    and v_claim.auth_continuation_started_at is not null
    and v_claim.auth_continuation_started_at < v_claim.expires_at
    and v_claim.auth_continuation_expires_at > v_now
    and v_claim.auth_continuation_consumed_at is null;

  if not v_has_claim_authority and not v_has_continuation_authority then
    if v_claim.expires_at <= v_now then
      update public.homepage_demo_claims as claim
      set status = 'expired'
      where claim.id = v_claim.id
        and claim.status = 'pending';
    end if;

    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

  v_effective_claim_expires_at :=
    case
      when v_has_continuation_authority then v_claim.auth_continuation_expires_at
      else v_claim.expires_at
    end;

  select trial.*
  into v_trial
  from public.homepage_demo_trials as trial
  where trial.id = v_claim.trial_id
  for update of trial;

  if not found then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  select draft.*
  into v_draft
  from public.homepage_demo_drafts as draft
  where draft.id = v_claim.draft_id
    and draft.trial_id = v_claim.trial_id
  for update of draft;

  if not found then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  v_now := clock_timestamp();

  if (v_trial.expires_at <= v_now or v_draft.expires_at <= v_now)
    and not v_has_continuation_authority then
    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

  if v_trial.public_token_hash is distinct from v_claim.public_token_hash
    or v_trial.session_token_hash is distinct from v_claim.session_token_hash
    or v_draft.trial_id is distinct from v_trial.id
    or v_trial.input_type is distinct from 'text'
    or v_trial.status is distinct from 'review_ready'
    or v_trial.risk_state is distinct from 'allowed'
    or v_trial.claimed_by_user_id is not null
    or v_trial.claimed_at is not null
    or v_draft.status is distinct from 'ready'
    or v_draft.claimed_by_user_id is not null
    or v_draft.claimed_at is not null
    or v_draft.normalized_result is null then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  select authority.*
  into v_authority
  from public.homepage_demo_duplicate_override_authorities as authority
  where authority.claim_id = v_claim.id
    and authority.status = 'pending'
  order by authority.created_at asc, authority.id asc
  limit 1
  for update of authority;

  if found then
    if v_authority.expires_at <= v_now then
      update public.homepage_demo_duplicate_override_authorities as authority
      set
        status = 'expired',
        updated_at = v_now
      where authority.id = v_authority.id
        and authority.status = 'pending'
        and authority.consumed_at is null;
    elsif v_authority.authenticated_user_id is not distinct from p_authenticated_user_id
      and v_authority.request_hash is not distinct from p_request_hash
      and v_authority.import_groups_hash is not distinct from v_import_groups_hash
      and p_existing_authority_token_hash is not null
      and v_authority.authority_token_hash
        is not distinct from p_existing_authority_token_hash then
      return query
        select 'authority_reused'::text, false, v_authority.expires_at;
      return;
    else
      return query
        select 'authority_in_progress'::text, false, null::timestamptz;
      return;
    end if;
  end if;

  v_now := clock_timestamp();

  v_authority_expires_at :=
    least(v_effective_claim_expires_at, v_now + interval '5 minutes');

  if v_authority_expires_at <= v_now then
    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

  insert into public.homepage_demo_duplicate_override_authorities (
    claim_id,
    authenticated_user_id,
    authority_token_hash,
    request_hash,
    import_groups_hash,
    status,
    expires_at,
    consumed_at,
    created_at,
    updated_at
  )
  values (
    v_claim.id,
    p_authenticated_user_id,
    p_candidate_authority_token_hash,
    p_request_hash,
    v_import_groups_hash,
    'pending',
    v_authority_expires_at,
    null,
    v_now,
    v_now
  );

  return query
    select 'authority_prepared'::text, true, v_authority_expires_at;
end;
$function$;

REVOKE ALL ON FUNCTION public.prepare_homepage_demo_duplicate_override_v2(text, text, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_homepage_demo_duplicate_override_v2(text, text, uuid, text, text, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_homepage_demo_project_with_duplicate_override_v2(p_claim_token_hash text, p_auth_continuation_token_hash text, p_authenticated_user_id uuid, p_authority_token_hash text, p_request_hash text, p_import_groups jsonb)
 RETURNS TABLE(outcome text, saved_project_id uuid, created boolean)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_claim public.homepage_demo_claims%rowtype;
  v_authority public.homepage_demo_duplicate_override_authorities%rowtype;
  v_import_groups_hash text;
  v_save_outcome text;
  v_saved_project_id uuid;
  v_created boolean;
  v_row_count integer;
begin
  if (
      p_claim_token_hash is null
      and p_auth_continuation_token_hash is null
    )
    or (
      p_claim_token_hash is not null
      and p_claim_token_hash !~ '^[0-9a-f]{64}$'
    )
    or (
      p_auth_continuation_token_hash is not null
      and p_auth_continuation_token_hash !~ '^[0-9a-f]{64}$'
    )
    or p_authenticated_user_id is null
    or p_authority_token_hash is null
    or p_authority_token_hash !~ '^[0-9a-f]{64}$'
    or p_request_hash is null
    or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_import_groups is null
    or jsonb_typeof(p_import_groups) is distinct from 'array'
    or jsonb_array_length(p_import_groups) <> 1 then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if not homepage_demo_private.user_exists(p_authenticated_user_id) then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  v_import_groups_hash :=
    encode(sha256(convert_to(p_import_groups::text, 'UTF8')), 'hex');

  if p_claim_token_hash is not null then
    select claim.*
    into v_claim
    from public.homepage_demo_claims as claim
    where claim.claim_token_hash = p_claim_token_hash
    for update of claim;
  else
    select claim.*
    into v_claim
    from public.homepage_demo_claims as claim
    where claim.auth_continuation_token_hash = p_auth_continuation_token_hash
    for update of claim;
  end if;

  if not found then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if v_claim.status = 'claimed' then
    if v_claim.claimed_by_user_id is distinct from p_authenticated_user_id
      or v_claim.saved_project_id is null
      or v_claim.claimed_at is null then
      return query select 'invalid_claim'::text, null::uuid, false;
      return;
    end if;

    return query
      select 'already_claimed'::text, v_claim.saved_project_id, false;
    return;
  end if;

  if v_claim.status = 'expired' then
    return query select 'expired'::text, null::uuid, false;
    return;
  end if;

  if v_claim.status <> 'pending' then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  select authority.*
  into v_authority
  from public.homepage_demo_duplicate_override_authorities as authority
  where authority.authority_token_hash = p_authority_token_hash
  for update of authority;

  if not found then
    return query
      select 'duplicate_authority_unavailable'::text, null::uuid, false;
    return;
  end if;

  v_now := clock_timestamp();

  if v_authority.status = 'pending'
    and v_authority.expires_at <= v_now then
    update public.homepage_demo_duplicate_override_authorities as authority
    set
      status = 'expired',
      updated_at = v_now
    where authority.id = v_authority.id
      and authority.status = 'pending'
      and authority.consumed_at is null;

    return query
      select 'duplicate_authority_expired'::text, null::uuid, false;
    return;
  end if;

  if v_authority.status = 'expired' then
    return query
      select 'duplicate_authority_expired'::text, null::uuid, false;
    return;
  end if;

  if v_authority.claim_id is distinct from v_claim.id
    or v_authority.authenticated_user_id is distinct from p_authenticated_user_id
    or v_authority.status is distinct from 'pending'
    or v_authority.consumed_at is not null
    or v_authority.request_hash is distinct from p_request_hash
    or v_authority.import_groups_hash is distinct from v_import_groups_hash then
    return query
      select 'duplicate_authority_unavailable'::text, null::uuid, false;
    return;
  end if;

  select save_result.outcome,
         save_result.saved_project_id,
         save_result.created
  into v_save_outcome,
       v_saved_project_id,
       v_created
  from public.claim_homepage_demo_project_v2(
    p_claim_token_hash,
    p_auth_continuation_token_hash,
    p_authenticated_user_id,
    p_request_hash,
    p_import_groups,
    true
  ) as save_result;

  if not found then
    return query select 'invalid_claim'::text, null::uuid, false;
    return;
  end if;

  if v_save_outcome = 'saved' then
    v_now := clock_timestamp();

    update public.homepage_demo_duplicate_override_authorities as authority
    set
      status = 'consumed',
      consumed_at = v_now,
      updated_at = v_now
    where authority.id = v_authority.id
      and authority.authority_token_hash = p_authority_token_hash
      and authority.claim_id = v_claim.id
      and authority.authenticated_user_id = p_authenticated_user_id
      and authority.status = 'pending'
      and authority.consumed_at is null
      and authority.expires_at > v_now
      and authority.request_hash = p_request_hash
      and authority.import_groups_hash = v_import_groups_hash;

    get diagnostics v_row_count = row_count;

    if v_row_count <> 1 then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_DUPLICATE_OVERRIDE_CONFLICT';
    end if;
  end if;

  return query select v_save_outcome, v_saved_project_id, v_created;
end;
$function$;

REVOKE ALL ON FUNCTION public.claim_homepage_demo_project_with_duplicate_override_v2(text, text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_homepage_demo_project_with_duplicate_override_v2(text, text, uuid, text, text, jsonb) TO service_role;
