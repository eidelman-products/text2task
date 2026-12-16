-- Environment-specific limits are activated separately by the owner.
alter table public.homepage_demo_admission_config
  add column ip_30_day_success_limit integer check (ip_30_day_success_limit > 0);

create index homepage_demo_ip_success_window
  on public.homepage_demo_admission_attempts (ip_identity_digest, review_ready_at)
  where status in ('admitted', 'processing', 'review_ready');

-- Receipts survive short-lived attempt cleanup, without IP, browser or draft data.
-- Standard short-context USD per million tokens, December 2026. Unknown usage
-- or unpriced models stay null. Stored estimates preserve historical pricing.
create table public.homepage_demo_provider_usage (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid unique references public.homepage_demo_admission_attempts(id) on delete set null,
  recorded_at timestamptz not null default now(),
  input_type text not null check (input_type in ('text','image')),
  model text not null check (model ~ '^[A-Za-z0-9._:-]{1,128}$'),
  input_tokens integer check (input_tokens >= 0),
  cached_input_tokens integer check (cached_input_tokens between 0 and input_tokens),
  output_tokens integer check (output_tokens >= 0),
  estimated_cost_usd numeric(16,8) generated always as (
    case when model ~ '^gpt-6[.]1-terra(-[0-9]{4}-[0-9]{2}-[0-9]{2})?$'
      then ((input_tokens - cached_input_tokens) + 0.05 * cached_input_tokens
            + 5.0 * output_tokens) / 1000000
    end
  ) stored
);
alter table public.homepage_demo_provider_usage enable row level security;
revoke all on table public.homepage_demo_provider_usage from public, anon, authenticated, service_role;
grant insert (attempt_id, input_type, model, input_tokens, cached_input_tokens, output_tokens)
  on public.homepage_demo_provider_usage to service_role;

CREATE OR REPLACE FUNCTION public.admit_homepage_demo_trial(p_public_token_hash text, p_session_token_hash text, p_device_token_hash text, p_ip_identity_digest text, p_idempotency_key_hash text, p_capacity_lease_token_hash text, p_input_type text)
 RETURNS TABLE(decision text, attempt_id uuid, trial_id uuid, trial_status text, trial_expires_at timestamp with time zone, lease_expires_at timestamp with time zone, idempotent boolean)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_hash_pattern constant text := '^[0-9a-f]{64}$';
  v_ip_digest_pattern constant text := '^v[1-9][0-9]*:[0-9a-f]{64}$';
  v_now timestamptz := pg_catalog.now();
  v_hour_window timestamptz := pg_catalog.date_trunc('hour', v_now, 'UTC');
  v_day_window timestamptz := pg_catalog.date_trunc('day', v_now, 'UTC');
  v_config public.homepage_demo_admission_config%rowtype;
  v_attempt public.homepage_demo_admission_attempts%rowtype;
  v_trial public.homepage_demo_trials%rowtype;
  v_trial_found boolean := false;
  v_existing_lease_expires_at timestamptz;
  v_requested_units integer;
  v_session_count integer;
  v_device_count integer;
  v_ip_hour_count integer;
  v_ip_day_count integer;
  v_rejection_decision text;
  v_rejected_attempt_id uuid;
  v_active_global_units integer;
  v_active_workload_units integer;
  v_hour_bucket_id uuid;
  v_day_bucket_id uuid;
  v_hour_reserved_units integer;
  v_hour_spent_units integer;
  v_day_reserved_units integer;
  v_day_spent_units integer;
  v_trial_id uuid;
  v_trial_status text;
  v_trial_risk_state text;
  v_trial_expires_at timestamptz;
  v_trial_created boolean;
  v_transition_changed boolean;
  v_attempt_id uuid;
  v_lease_expires_at timestamptz;
  v_constraint_name text;
  v_exception_message text;
begin
  if p_public_token_hash is null
    or p_public_token_hash !~ v_hash_pattern
    or p_session_token_hash is null
    or p_session_token_hash !~ v_hash_pattern
    or p_device_token_hash is null
    or p_device_token_hash !~ v_hash_pattern
    or p_idempotency_key_hash is null
    or p_idempotency_key_hash !~ v_hash_pattern
    or p_capacity_lease_token_hash is null
    or p_capacity_lease_token_hash !~ v_hash_pattern
    or p_ip_identity_digest is null
    or p_ip_identity_digest !~ v_ip_digest_pattern
    or p_input_type is null
    or p_input_type not in ('text', 'image') then
    raise exception using
      errcode = '22023',
      message = 'HOMEPAGE_DEMO_ADMISSION_INVALID_INPUT';
  end if;

  select config.*
  into v_config
  from public.homepage_demo_admission_config as config
  where config.id = 1
  for update of config;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_ADMISSION_CONFIG_MISSING';
  end if;

  if not v_config.admission_enabled then
    return query
      select
        'demo_disabled'::text,
        null::uuid,
        null::uuid,
        null::text,
        null::timestamptz,
        null::timestamptz,
        false;
    return;
  end if;

  if (p_input_type = 'text' and not v_config.text_enabled)
    or (p_input_type = 'image' and not v_config.image_enabled) then
    return query
      select
        'workload_disabled'::text,
        null::uuid,
        null::uuid,
        null::text,
        null::timestamptz,
        null::timestamptz,
        false;
    return;
  end if;

  v_requested_units := case
    when p_input_type = 'text' then v_config.text_cost_units
    else v_config.image_cost_units
  end;

  select attempt.*
  into v_attempt
  from public.homepage_demo_admission_attempts as attempt
  where attempt.idempotency_key_hash = p_idempotency_key_hash
  for update of attempt;

  if found then
    if v_attempt.session_token_hash <> p_session_token_hash
      or v_attempt.device_token_hash <> p_device_token_hash
      or v_attempt.ip_identity_digest <> p_ip_identity_digest
      or v_attempt.input_type <> p_input_type then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_IDEMPOTENCY_CONFLICT';
    end if;

    v_trial_found := false;
    if v_attempt.trial_id is not null then
      select trial.*
      into v_trial
      from public.homepage_demo_trials as trial
      where trial.id = v_attempt.trial_id;

      v_trial_found := found;

      if v_trial_found and v_trial.public_token_hash <> p_public_token_hash then
        raise exception using
          errcode = 'P0001',
          message = 'HOMEPAGE_DEMO_ADMISSION_IDEMPOTENCY_CONFLICT';
      end if;
    end if;

    v_existing_lease_expires_at := null;
    select capacity.lease_expires_at
    into v_existing_lease_expires_at
    from public.homepage_demo_capacity_reservations as capacity
    where capacity.attempt_id = v_attempt.id
      and capacity.status = 'active'
    order by capacity.created_at desc
    limit 1;

    if v_attempt.status in ('admitted', 'processing') then
      return query
        select
          'admitted'::text,
          v_attempt.id,
          case when v_trial_found then v_trial.id else null::uuid end,
          case when v_trial_found then v_trial.status else null::text end,
          case when v_trial_found then v_trial.expires_at else null::timestamptz end,
          v_existing_lease_expires_at,
          true;
      return;
    end if;

    if v_attempt.status = 'review_ready' then
      return query
        select
          'review_ready'::text,
          v_attempt.id,
          case when v_trial_found then v_trial.id else null::uuid end,
          case when v_trial_found then v_trial.status else null::text end,
          case when v_trial_found then v_trial.expires_at else null::timestamptz end,
          null::timestamptz,
          true;
      return;
    end if;

    if v_attempt.status = 'rejected' then
      if v_attempt.decision_code is null
        or v_attempt.decision_code not in (
          'rate_limited',
          'trial_already_used',
          'capacity_unavailable',
          'budget_unavailable'
        ) then
        raise exception using
          errcode = 'P0001',
          message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
      end if;

      return query
        select
          v_attempt.decision_code,
          v_attempt.id,
          null::uuid,
          null::text,
          null::timestamptz,
          null::timestamptz,
          true;
      return;
    end if;

    if v_attempt.status = 'failed' then
      return query
        select
          'processing_failed'::text,
          v_attempt.id,
          case when v_trial_found then v_trial.id else null::uuid end,
          case when v_trial_found then v_trial.status else null::text end,
          case when v_trial_found then v_trial.expires_at else null::timestamptz end,
          null::timestamptz,
          true;
      return;
    end if;

    if v_attempt.status = 'blocked' then
      return query
        select
          'trial_unavailable'::text,
          v_attempt.id,
          case when v_trial_found then v_trial.id else null::uuid end,
          case when v_trial_found then v_trial.status else null::text end,
          case when v_trial_found then v_trial.expires_at else null::timestamptz end,
          null::timestamptz,
          true;
      return;
    end if;

    return query
      select
        'expired'::text,
        v_attempt.id,
        case when v_trial_found then v_trial.id else null::uuid end,
        case when v_trial_found then v_trial.status else null::text end,
        case when v_trial_found then v_trial.expires_at else null::timestamptz end,
        null::timestamptz,
        true;
    return;
  end if;

  insert into public.homepage_demo_rate_limit_buckets as bucket (
    scope,
    action,
    identity_digest,
    window_start,
    window_seconds,
    request_count,
    expires_at
  )
  values (
    'session',
    'admission',
    p_session_token_hash,
    v_hour_window,
    3600,
    1,
    v_hour_window + interval '1 hour' + (v_config.rate_bucket_retention_seconds * interval '1 second')
  )
  on conflict (scope, action, identity_digest, window_start, window_seconds)
  do update set
    request_count = bucket.request_count + 1,
    expires_at = greatest(bucket.expires_at, excluded.expires_at)
  returning bucket.request_count into v_session_count;

  insert into public.homepage_demo_rate_limit_buckets as bucket (
    scope,
    action,
    identity_digest,
    window_start,
    window_seconds,
    request_count,
    expires_at
  )
  values (
    'device',
    'admission',
    p_device_token_hash,
    v_day_window,
    86400,
    1,
    v_day_window + interval '1 day' + (v_config.rate_bucket_retention_seconds * interval '1 second')
  )
  on conflict (scope, action, identity_digest, window_start, window_seconds)
  do update set
    request_count = bucket.request_count + 1,
    expires_at = greatest(bucket.expires_at, excluded.expires_at)
  returning bucket.request_count into v_device_count;

  insert into public.homepage_demo_rate_limit_buckets as bucket (
    scope,
    action,
    identity_digest,
    window_start,
    window_seconds,
    request_count,
    expires_at
  )
  values (
    'ip',
    'admission',
    p_ip_identity_digest,
    v_hour_window,
    3600,
    1,
    v_hour_window + interval '1 hour' + (v_config.rate_bucket_retention_seconds * interval '1 second')
  )
  on conflict (scope, action, identity_digest, window_start, window_seconds)
  do update set
    request_count = bucket.request_count + 1,
    expires_at = greatest(bucket.expires_at, excluded.expires_at)
  returning bucket.request_count into v_ip_hour_count;

  insert into public.homepage_demo_rate_limit_buckets as bucket (
    scope,
    action,
    identity_digest,
    window_start,
    window_seconds,
    request_count,
    expires_at
  )
  values (
    'ip',
    'admission',
    p_ip_identity_digest,
    v_day_window,
    86400,
    1,
    v_day_window + interval '1 day' + (v_config.rate_bucket_retention_seconds * interval '1 second')
  )
  on conflict (scope, action, identity_digest, window_start, window_seconds)
  do update set
    request_count = bucket.request_count + 1,
    expires_at = greatest(bucket.expires_at, excluded.expires_at)
  returning bucket.request_count into v_ip_day_count;

  if v_session_count > v_config.session_attempt_limit
    or v_device_count > v_config.device_attempt_limit
    or v_ip_hour_count > v_config.ip_hour_attempt_limit
    or v_ip_day_count > v_config.ip_day_attempt_limit
    or exists (
      select 1 from public.homepage_demo_rate_limit_buckets as failure
      where failure.scope = 'ip' and failure.action = 'challenge_failure'
        and failure.identity_digest = p_ip_identity_digest
        and failure.window_start = v_hour_window and failure.window_seconds = 3600
        and failure.request_count >= v_config.challenge_failure_limit
    ) then
    v_rejection_decision := 'rate_limited';
  end if;

  -- Admissions serialize on config FOR UPDATE. Count outstanding attempts
  -- as reservations until failure or stale-lease recovery releases them.
  -- Completion atomically replaces a reservation with a dated success.
  if v_rejection_decision is null and v_config.ip_30_day_success_limit is not null
    and (
      select count(*) from public.homepage_demo_admission_attempts as prior
      where prior.ip_identity_digest = p_ip_identity_digest
        and prior.status in ('admitted', 'processing', 'review_ready')
        and (prior.status in ('admitted', 'processing')
          or prior.review_ready_at > v_now - interval '720 hours')
    ) >= v_config.ip_30_day_success_limit then
    v_rejection_decision := 'trial_already_used';
  end if;

  update public.homepage_demo_trial_entitlements as entitlement
  set
    status = 'expired',
    trial_id = null,
    consumed_at = null,
    released_at = null
  where (
      (
        entitlement.scope = 'session'
        and entitlement.identity_digest = p_session_token_hash
      )
      or (
        entitlement.scope = 'device'
        and entitlement.identity_digest = p_device_token_hash
      )
    )
    and entitlement.status = 'reserved'
    and (
      entitlement.reservation_expires_at <= v_now
      or entitlement.expires_at <= v_now
    );

  update public.homepage_demo_trial_entitlements as entitlement
  set
    status = 'expired',
    trial_id = null,
    consumed_at = null,
    released_at = null
  where (
      (
        entitlement.scope = 'session'
        and entitlement.identity_digest = p_session_token_hash
      )
      or (
        entitlement.scope = 'device'
        and entitlement.identity_digest = p_device_token_hash
      )
    )
    and entitlement.status = 'consumed'
    and entitlement.expires_at <= v_now;

  if v_rejection_decision is null then
    perform 1
    from public.homepage_demo_trial_entitlements as entitlement
    where (
        (
          entitlement.scope = 'session'
          and entitlement.identity_digest = p_session_token_hash
        )
        or (
          entitlement.scope = 'device'
          and entitlement.identity_digest = p_device_token_hash
        )
      )
      and entitlement.status in ('reserved', 'consumed')
    order by entitlement.created_at
    limit 1
    for update of entitlement;

    if found then
      v_rejection_decision := 'trial_already_used';
    end if;
  end if;

  if v_rejection_decision is null then
    select coalesce(sum(capacity.reserved_units), 0)::integer
    into v_active_global_units
    from public.homepage_demo_capacity_reservations as capacity
    where capacity.status = 'active'
      and capacity.lease_expires_at > v_now;

    select coalesce(sum(capacity.reserved_units), 0)::integer
    into v_active_workload_units
    from public.homepage_demo_capacity_reservations as capacity
    where capacity.status = 'active'
      and capacity.workload_type = p_input_type
      and capacity.lease_expires_at > v_now;

    if v_active_global_units + 1 > v_config.global_concurrency_limit
      or (
        p_input_type = 'text'
        and v_active_workload_units + 1 > v_config.text_concurrency_limit
      )
      or (
        p_input_type = 'image'
        and v_active_workload_units + 1 > v_config.image_concurrency_limit
      ) then
      v_rejection_decision := 'capacity_unavailable';
    end if;
  end if;

  if v_rejection_decision is null then
    insert into public.homepage_demo_cost_buckets as bucket (
      window_kind,
      window_start,
      window_seconds,
      reserved_units,
      spent_units,
      expires_at
    )
    values (
      'hour',
      v_hour_window,
      3600,
      0,
      0,
      v_hour_window + interval '1 hour' + (v_config.cost_accounting_retention_seconds * interval '1 second')
    )
    on conflict (window_kind, window_start)
    do update set
      expires_at = greatest(bucket.expires_at, excluded.expires_at)
    returning
      bucket.id,
      bucket.reserved_units,
      bucket.spent_units
    into
      v_hour_bucket_id,
      v_hour_reserved_units,
      v_hour_spent_units;

    insert into public.homepage_demo_cost_buckets as bucket (
      window_kind,
      window_start,
      window_seconds,
      reserved_units,
      spent_units,
      expires_at
    )
    values (
      'day',
      v_day_window,
      86400,
      0,
      0,
      v_day_window + interval '1 day' + (v_config.cost_accounting_retention_seconds * interval '1 second')
    )
    on conflict (window_kind, window_start)
    do update set
      expires_at = greatest(bucket.expires_at, excluded.expires_at)
    returning
      bucket.id,
      bucket.reserved_units,
      bucket.spent_units
    into
      v_day_bucket_id,
      v_day_reserved_units,
      v_day_spent_units;

    if v_hour_reserved_units + v_hour_spent_units + v_requested_units > v_config.hourly_budget_units
      or v_day_reserved_units + v_day_spent_units + v_requested_units > v_config.daily_budget_units then
      v_rejection_decision := 'budget_unavailable';
    end if;
  end if;

  if v_rejection_decision is not null then
    insert into public.homepage_demo_admission_attempts (
      idempotency_key_hash,
      trial_id,
      session_token_hash,
      device_token_hash,
      ip_identity_digest,
      input_type,
      status,
      decision_code,
      estimated_cost_units,
      retention_expires_at
    )
    values (
      p_idempotency_key_hash,
      null,
      p_session_token_hash,
      p_device_token_hash,
      p_ip_identity_digest,
      p_input_type,
      'rejected',
      v_rejection_decision,
      v_requested_units,
      v_now + (v_config.admission_attempt_retention_seconds * interval '1 second')
    )
    returning id into v_rejected_attempt_id;

    return query
      select
        v_rejection_decision,
        v_rejected_attempt_id,
        null::uuid,
        null::text,
        null::timestamptz,
        null::timestamptz,
        false;
    return;
  end if;

  v_lease_expires_at := v_now + (v_config.processing_lease_seconds * interval '1 second');

  begin
    select created_trial.trial_id,
      created_trial.status,
      created_trial.risk_state,
      created_trial.expires_at,
      created_trial.created
    into
      v_trial_id,
      v_trial_status,
      v_trial_risk_state,
      v_trial_expires_at,
      v_trial_created
    from public.create_homepage_demo_trial(
      p_public_token_hash,
      p_session_token_hash,
      p_idempotency_key_hash,
      p_input_type,
      v_now + (v_config.trial_ttl_seconds * interval '1 second')
    ) as created_trial;

    if not v_trial_created then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
    end if;

    select validating_trial.trial_id,
      validating_trial.status,
      validating_trial.risk_state,
      validating_trial.expires_at,
      validating_trial.changed
    into
      v_trial_id,
      v_trial_status,
      v_trial_risk_state,
      v_trial_expires_at,
      v_transition_changed
    from public.advance_homepage_demo_trial(
      v_trial_id,
      'created',
      'validating',
      'allowed'
    ) as validating_trial;

    if not v_transition_changed then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
    end if;

    select queued_trial.trial_id,
      queued_trial.status,
      queued_trial.risk_state,
      queued_trial.expires_at,
      queued_trial.changed
    into
      v_trial_id,
      v_trial_status,
      v_trial_risk_state,
      v_trial_expires_at,
      v_transition_changed
    from public.advance_homepage_demo_trial(
      v_trial_id,
      'validating',
      'queued',
      'allowed'
    ) as queued_trial;

    if not v_transition_changed
      or v_trial_status <> 'queued'
      or v_trial_risk_state <> 'allowed' then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
    end if;

    insert into public.homepage_demo_admission_attempts (
      idempotency_key_hash,
      trial_id,
      session_token_hash,
      device_token_hash,
      ip_identity_digest,
      input_type,
      status,
      decision_code,
      estimated_cost_units,
      retention_expires_at
    )
    values (
      p_idempotency_key_hash,
      v_trial_id,
      p_session_token_hash,
      p_device_token_hash,
      p_ip_identity_digest,
      p_input_type,
      'admitted',
      null,
      v_requested_units,
      v_now + (v_config.admission_attempt_retention_seconds * interval '1 second')
    )
    returning id into v_attempt_id;

    insert into public.homepage_demo_trial_entitlements (
      attempt_id,
      trial_id,
      scope,
      identity_digest,
      status,
      reservation_expires_at,
      expires_at
    )
    values
      (
        v_attempt_id,
        null,
        'session',
        p_session_token_hash,
        'reserved',
        v_lease_expires_at,
        v_now + (v_config.session_entitlement_seconds * interval '1 second')
      ),
      (
        v_attempt_id,
        null,
        'device',
        p_device_token_hash,
        'reserved',
        v_lease_expires_at,
        v_now + (v_config.device_entitlement_seconds * interval '1 second')
      );

    insert into public.homepage_demo_capacity_reservations (
      attempt_id,
      workload_type,
      lease_token_hash,
      reserved_units,
      status,
      lease_expires_at,
      retention_expires_at
    )
    values (
      v_attempt_id,
      p_input_type,
      p_capacity_lease_token_hash,
      1,
      'active',
      v_lease_expires_at,
      v_now + (v_config.capacity_reservation_retention_seconds * interval '1 second')
    );

    update public.homepage_demo_cost_buckets as bucket
    set reserved_units = bucket.reserved_units + v_requested_units
    where bucket.id = v_hour_bucket_id
      and bucket.window_kind = 'hour';

    update public.homepage_demo_cost_buckets as bucket
    set reserved_units = bucket.reserved_units + v_requested_units
    where bucket.id = v_day_bucket_id
      and bucket.window_kind = 'day';

    insert into public.homepage_demo_cost_reservations (
      attempt_id,
      hour_bucket_id,
      hour_bucket_kind,
      day_bucket_id,
      day_bucket_kind,
      reserved_units,
      finalized_units,
      status,
      provider_call_started_at,
      finalized_at,
      released_at,
      expired_at,
      retention_expires_at
    )
    values (
      v_attempt_id,
      v_hour_bucket_id,
      'hour',
      v_day_bucket_id,
      'day',
      v_requested_units,
      null,
      'reserved',
      null,
      null,
      null,
      null,
      v_now + (v_config.cost_accounting_retention_seconds * interval '1 second')
    );
  exception
    when unique_violation then
      get stacked diagnostics v_constraint_name = constraint_name;

      if v_constraint_name = 'homepage_demo_capacity_reservations_lease_unique' then
        raise exception using
          errcode = 'P0001',
          message = 'HOMEPAGE_DEMO_ADMISSION_TOKEN_COLLISION';
      end if;

      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
    when check_violation or foreign_key_violation or not_null_violation then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
    when raise_exception then
      get stacked diagnostics v_exception_message = message_text;

      if v_exception_message = 'HOMEPAGE_DEMO_TOKEN_HASH_COLLISION' then
        raise exception using
          errcode = 'P0001',
          message = 'HOMEPAGE_DEMO_ADMISSION_TOKEN_COLLISION';
      end if;

      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT';
    when others then
      raise exception using
        errcode = 'P0001',
        message = 'HOMEPAGE_DEMO_ADMISSION_REPOSITORY_UNAVAILABLE';
  end;

  return query
    select
      'admitted'::text,
      v_attempt_id,
      v_trial_id,
      v_trial_status,
      v_trial_expires_at,
      v_lease_expires_at,
      false;
exception
  when others then
    get stacked diagnostics v_exception_message = message_text;

    if v_exception_message = 'HOMEPAGE_DEMO_ADMISSION_INVALID_INPUT' then
      raise exception using
        errcode = '22023',
        message = 'HOMEPAGE_DEMO_ADMISSION_INVALID_INPUT';
    end if;

    if v_exception_message in (
      'HOMEPAGE_DEMO_ADMISSION_CONFIG_MISSING',
      'HOMEPAGE_DEMO_ADMISSION_IDEMPOTENCY_CONFLICT',
      'HOMEPAGE_DEMO_ADMISSION_TOKEN_COLLISION',
      'HOMEPAGE_DEMO_ADMISSION_STATE_CONFLICT',
      'HOMEPAGE_DEMO_ADMISSION_REPOSITORY_UNAVAILABLE'
    ) then
      raise exception using
        errcode = 'P0001',
        message = v_exception_message;
    end if;

    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_ADMISSION_REPOSITORY_UNAVAILABLE';
end;
$function$;

REVOKE ALL ON FUNCTION public.admit_homepage_demo_trial(text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admit_homepage_demo_trial(text, text, text, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_homepage_demo_challenge_failure(p_ip_identity_digest text)
 RETURNS TABLE(decision text, blocked boolean)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_ip_digest_pattern constant text := '^v[1-9][0-9]*:[0-9a-f]{64}$';
  v_now timestamptz := pg_catalog.now();
  v_hour_window timestamptz := pg_catalog.date_trunc('hour', v_now, 'UTC');
  v_config public.homepage_demo_admission_config%rowtype;
  v_challenge_count integer;
  v_exception_message text;
begin
  if p_ip_identity_digest is null
    or p_ip_identity_digest !~ v_ip_digest_pattern then
    raise exception using
      errcode = '22023',
      message = 'HOMEPAGE_DEMO_ADMISSION_INVALID_INPUT';
  end if;

  select config.*
  into v_config
  from public.homepage_demo_admission_config as config
  where config.id = 1
  for update of config;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_ADMISSION_CONFIG_MISSING';
  end if;

  if not v_config.admission_enabled then
    return query
      select
        'demo_disabled'::text,
        false;
    return;
  end if;

  if not v_config.challenge_required then
    return query
      select
        'challenge_not_required'::text,
        false;
    return;
  end if;

  insert into public.homepage_demo_rate_limit_buckets as bucket (
    scope,
    action,
    identity_digest,
    window_start,
    window_seconds,
    request_count,
    expires_at
  )
  values (
    'ip',
    'challenge_failure',
    p_ip_identity_digest,
    v_hour_window,
    3600,
    1,
    v_hour_window + interval '1 hour' + (v_config.rate_bucket_retention_seconds * interval '1 second')
  )
  on conflict (scope, action, identity_digest, window_start, window_seconds)
  do update set
    request_count = bucket.request_count + 1,
    expires_at = greatest(bucket.expires_at, excluded.expires_at)
  returning bucket.request_count into v_challenge_count;

  if v_challenge_count >= v_config.challenge_failure_limit then
    return query
      select
        'rate_limited'::text,
        true;
    return;
  end if;

  return query
    select
      'challenge_failed'::text,
      false;
exception
  when others then
    get stacked diagnostics v_exception_message = message_text;

    if v_exception_message = 'HOMEPAGE_DEMO_ADMISSION_INVALID_INPUT' then
      raise exception using
        errcode = '22023',
        message = 'HOMEPAGE_DEMO_ADMISSION_INVALID_INPUT';
    end if;

    if v_exception_message in (
      'HOMEPAGE_DEMO_ADMISSION_CONFIG_MISSING',
      'HOMEPAGE_DEMO_ADMISSION_REPOSITORY_UNAVAILABLE'
    ) then
      raise exception using
        errcode = 'P0001',
        message = v_exception_message;
    end if;

    raise exception using
      errcode = 'P0001',
      message = 'HOMEPAGE_DEMO_ADMISSION_REPOSITORY_UNAVAILABLE';
end;
$function$;

REVOKE ALL ON FUNCTION public.record_homepage_demo_challenge_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_homepage_demo_challenge_failure(text) TO service_role;

CREATE OR REPLACE FUNCTION public.purge_homepage_demo_retention(p_limit integer DEFAULT 1000)
 RETURNS TABLE(purged_trials integer, deleted_entitlements integer, deleted_attempts integer, deleted_rate_buckets integer, deleted_capacity_reservations integer, deleted_cost_reservations integer, deleted_cost_buckets integer)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz := now();
  v_limit integer := coalesce(p_limit, 1000);
begin
  if v_limit <= 0 then
    v_limit := 1000;
  end if;

  if v_limit > 1000 then
    v_limit := 1000;
  end if;

  purged_trials := 0;
  deleted_entitlements := 0;
  deleted_attempts := 0;
  deleted_rate_buckets := 0;
  deleted_capacity_reservations := 0;
  deleted_cost_reservations := 0;
  deleted_cost_buckets := 0;

  update public.homepage_demo_claims as claim
  set status = 'expired'
  where claim.status = 'pending'
    and claim.expires_at <= v_now
    and (
      claim.auth_continuation_expires_at is null
      or claim.auth_continuation_expires_at <= v_now
      or claim.auth_continuation_consumed_at is not null
    );

  with selected_trials as (
    select trial.id
    from public.homepage_demo_trials as trial
    where trial.expires_at <= v_now
      and trial.status <> 'claimed'
      and trial.claimed_by_user_id is null
      and trial.claimed_at is null
      and not exists (
        select 1
        from public.homepage_demo_claims as claim
        where claim.trial_id = trial.id
          and claim.status = 'pending'
          and claim.auth_continuation_token_hash is not null
          and claim.auth_continuation_expires_at > v_now
          and claim.auth_continuation_consumed_at is null
      )
      and not exists (
        select 1
        from public.homepage_demo_admission_attempts as attempt
        where attempt.trial_id = trial.id
          and attempt.status in ('admitted', 'processing')
      )
    order by trial.expires_at asc, trial.id asc
    limit v_limit
    for update of trial skip locked
  ),
  deleted_trials as (
    delete from public.homepage_demo_trials as trial
    using selected_trials
    where trial.id = selected_trials.id
    returning trial.id
  )
  select count(*)::integer
  into purged_trials
  from deleted_trials;

  with selected_entitlements as (
    select entitlement.id
    from public.homepage_demo_trial_entitlements as entitlement
    where entitlement.status in ('released', 'expired')
      and entitlement.expires_at <= v_now
      and not exists (
        select 1
        from public.homepage_demo_admission_attempts as attempt
        where attempt.id = entitlement.attempt_id
          and attempt.status in ('admitted', 'processing')
      )
      and not exists (
        select 1
        from public.homepage_demo_trials as trial
        where trial.id = entitlement.trial_id
          and (
            trial.expires_at > v_now
            or trial.status = 'claimed'
            or trial.claimed_by_user_id is not null
            or trial.claimed_at is not null
            or exists (
              select 1
              from public.homepage_demo_claims as claim
              where claim.trial_id = trial.id
                and claim.status = 'pending'
                and claim.auth_continuation_token_hash is not null
                and claim.auth_continuation_expires_at > v_now
                and claim.auth_continuation_consumed_at is null
            )
          )
      )
    order by entitlement.expires_at asc, entitlement.id asc
    limit v_limit
    for update of entitlement skip locked
  ),
  deleted_terminal_entitlements as (
    delete from public.homepage_demo_trial_entitlements as entitlement
    using selected_entitlements
    where entitlement.id = selected_entitlements.id
    returning entitlement.id
  )
  select count(*)::integer
  into deleted_entitlements
  from deleted_terminal_entitlements;

  with selected_capacity_reservations as (
    select capacity.id
    from public.homepage_demo_capacity_reservations as capacity
    where capacity.status in ('released', 'expired')
      and capacity.retention_expires_at <= v_now
      and not exists (
        select 1
        from public.homepage_demo_admission_attempts as attempt
        where attempt.id = capacity.attempt_id
          and attempt.status in ('admitted', 'processing')
      )
    order by capacity.retention_expires_at asc, capacity.id asc
    limit v_limit
    for update of capacity skip locked
  ),
  deleted_capacity as (
    delete from public.homepage_demo_capacity_reservations as capacity
    using selected_capacity_reservations
    where capacity.id = selected_capacity_reservations.id
    returning capacity.id
  )
  select count(*)::integer
  into deleted_capacity_reservations
  from deleted_capacity;

  with selected_cost_reservations as (
    select cost.id
    from public.homepage_demo_cost_reservations as cost
    where cost.status in ('released', 'expired')
      and cost.retention_expires_at <= v_now
      and not exists (
        select 1
        from public.homepage_demo_admission_attempts as attempt
        where attempt.id = cost.attempt_id
          and attempt.status in ('admitted', 'processing')
      )
    order by cost.retention_expires_at asc, cost.id asc
    limit v_limit
    for update of cost skip locked
  ),
  deleted_cost_reservation_rows as (
    delete from public.homepage_demo_cost_reservations as cost
    using selected_cost_reservations
    where cost.id = selected_cost_reservations.id
    returning cost.id
  )
  select count(*)::integer
  into deleted_cost_reservations
  from deleted_cost_reservation_rows;

  with selected_attempts as (
    select attempt.id
    from public.homepage_demo_admission_attempts as attempt
    -- Trial deletion detaches the attempt. Keep successes for the full
    -- rolling window even if the ordinary attempt retention is shorter.
    where (attempt.status in ('failed', 'blocked', 'rejected', 'released', 'expired')
      or (attempt.status = 'review_ready' and attempt.review_ready_at <= v_now - interval '720 hours'))
      and attempt.retention_expires_at <= v_now
      and not exists (
        select 1
        from public.homepage_demo_trials as trial
        where trial.id = attempt.trial_id
          and (
            trial.expires_at > v_now
            or trial.status = 'claimed'
            or trial.claimed_by_user_id is not null
            or trial.claimed_at is not null
            or exists (
              select 1
              from public.homepage_demo_claims as claim
              where claim.trial_id = trial.id
                and claim.status = 'pending'
                and claim.auth_continuation_token_hash is not null
                and claim.auth_continuation_expires_at > v_now
                and claim.auth_continuation_consumed_at is null
            )
          )
      )
    order by attempt.retention_expires_at asc, attempt.id asc
    limit v_limit
    for update of attempt skip locked
  ),
  deleted_attempt_rows as (
    delete from public.homepage_demo_admission_attempts as attempt
    using selected_attempts
    where attempt.id = selected_attempts.id
    returning attempt.id
  )
  select count(*)::integer
  into deleted_attempts
  from deleted_attempt_rows;

  with selected_rate_buckets as (
    select bucket.id
    from public.homepage_demo_rate_limit_buckets as bucket
    where bucket.expires_at <= v_now
    order by bucket.expires_at asc, bucket.id asc
    limit v_limit
    for update of bucket skip locked
  ),
  deleted_rate_bucket_rows as (
    delete from public.homepage_demo_rate_limit_buckets as bucket
    using selected_rate_buckets
    where bucket.id = selected_rate_buckets.id
    returning bucket.id
  )
  select count(*)::integer
  into deleted_rate_buckets
  from deleted_rate_bucket_rows;

  with selected_cost_buckets as (
    select bucket.id
    from public.homepage_demo_cost_buckets as bucket
    where bucket.expires_at <= v_now
    order by bucket.expires_at asc, bucket.id asc
    limit v_limit
    for update of bucket skip locked
  ),
  deleted_cost_bucket_rows as (
    delete from public.homepage_demo_cost_buckets as bucket
    using selected_cost_buckets
    where bucket.id = selected_cost_buckets.id
    returning bucket.id
  )
  select count(*)::integer
  into deleted_cost_buckets
  from deleted_cost_bucket_rows;

  return next;
end;
$function$;

REVOKE ALL ON FUNCTION public.purge_homepage_demo_retention(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_homepage_demo_retention(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_homepage_demo_claim_auth_continuation(p_claim_token_hash text, p_existing_continuation_token_hash text, p_candidate_continuation_token_hash text, p_continuation_ttl_seconds integer)
 RETURNS TABLE(outcome text, set_cookie boolean, expires_at timestamp with time zone)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_claim public.homepage_demo_claims%rowtype;
  v_trial public.homepage_demo_trials%rowtype;
  v_draft public.homepage_demo_drafts%rowtype;
  v_expires_at timestamptz;
begin
  if p_claim_token_hash is null
    or p_claim_token_hash !~ '^[0-9a-f]{64}$'
    or p_candidate_continuation_token_hash is null
    or p_candidate_continuation_token_hash !~ '^[0-9a-f]{64}$'
    or (
      p_existing_continuation_token_hash is not null
      and p_existing_continuation_token_hash !~ '^[0-9a-f]{64}$'
    )
    or p_continuation_ttl_seconds is null
    or p_continuation_ttl_seconds < 900
    or p_continuation_ttl_seconds > 7200 then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  select claim.*
  into v_claim
  from public.homepage_demo_claims as claim
  where claim.claim_token_hash = p_claim_token_hash
  for update of claim;

  if not found then
    return query select 'invalid_claim'::text, false, null::timestamptz;
    return;
  end if;

  if v_claim.status = 'claimed' then
    return query select 'already_claimed'::text, false, null::timestamptz;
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

  if v_claim.auth_continuation_token_hash is not null then
    if v_claim.auth_continuation_expires_at > v_now
      and v_claim.auth_continuation_consumed_at is null then
      if p_existing_continuation_token_hash is not null
        and v_claim.auth_continuation_token_hash
          is not distinct from p_existing_continuation_token_hash then
        return query
          select
            'continuation_reused'::text,
            false,
            v_claim.auth_continuation_expires_at;
        return;
      end if;

      return query
        select 'continuation_in_progress'::text, false, null::timestamptz;
      return;
    end if;

    if v_claim.expires_at <= v_now then
      update public.homepage_demo_claims as claim
      set status = 'expired'
      where claim.id = v_claim.id
        and claim.status = 'pending'
        and claim.auth_continuation_consumed_at is null;

      return query select 'expired'::text, false, null::timestamptz;
      return;
    end if;

    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

  if v_claim.expires_at <= v_now then
    update public.homepage_demo_claims as claim
    set status = 'expired'
    where claim.id = v_claim.id
      and claim.status = 'pending';

    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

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

  if v_trial.expires_at <= v_now
    or v_draft.expires_at <= v_now then
    update public.homepage_demo_claims as claim
    set status = 'expired'
    where claim.id = v_claim.id
      and claim.status = 'pending';

    return query select 'expired'::text, false, null::timestamptz;
    return;
  end if;

  if v_trial.public_token_hash is distinct from v_claim.public_token_hash
    or v_trial.session_token_hash is distinct from v_claim.session_token_hash
    or v_draft.trial_id is distinct from v_trial.id
    or v_trial.input_type is null or v_trial.input_type not in ('text', 'image')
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

  v_expires_at :=
    v_now + (p_continuation_ttl_seconds * interval '1 second');

  update public.homepage_demo_claims as claim
  set
    auth_continuation_token_hash = p_candidate_continuation_token_hash,
    auth_continuation_started_at = v_now,
    auth_continuation_expires_at = v_expires_at,
    auth_continuation_consumed_at = null
  where claim.id = v_claim.id
    and claim.status = 'pending'
    and claim.claim_token_hash = p_claim_token_hash
    and claim.expires_at > v_now
    and claim.auth_continuation_token_hash is null
    and claim.auth_continuation_started_at is null
    and claim.auth_continuation_expires_at is null
    and claim.auth_continuation_consumed_at is null;

  if not found then
    return query
      select 'continuation_in_progress'::text, false, null::timestamptz;
    return;
  end if;

  return query
    select 'continuation_prepared'::text, true, v_expires_at;
end;
$function$;

REVOKE ALL ON FUNCTION public.prepare_homepage_demo_claim_auth_continuation(text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_homepage_demo_claim_auth_continuation(text, text, text, integer) TO service_role;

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
    or v_trial.input_type is null or v_trial.input_type not in ('text', 'image')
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
      or v_task->>'source' is distinct from v_trial.input_type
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
    or v_trial.input_type is null or v_trial.input_type not in ('text', 'image')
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
      or v_task->>'source' is distinct from v_trial.input_type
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

CREATE OR REPLACE FUNCTION public.prepare_homepage_demo_duplicate_override(p_claim_token_hash text, p_authenticated_user_id uuid, p_existing_authority_token_hash text DEFAULT NULL::text, p_candidate_authority_token_hash text DEFAULT NULL::text, p_request_hash text DEFAULT NULL::text, p_import_groups jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(outcome text, set_cookie boolean, expires_at timestamp with time zone)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz;
  v_claim public.homepage_demo_claims%rowtype;
  v_trial public.homepage_demo_trials%rowtype;
  v_draft public.homepage_demo_drafts%rowtype;
  v_authority public.homepage_demo_duplicate_override_authorities%rowtype;
  v_import_groups_hash text;
  v_authority_expires_at timestamptz;
begin
  if p_claim_token_hash is null
    or p_claim_token_hash !~ '^[0-9a-f]{64}$'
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
    return query
      select
        'invalid_claim'::text,
        false,
        null::timestamptz;
    return;
  end if;

  if not homepage_demo_private.user_exists(p_authenticated_user_id) then
    return query
      select
        'invalid_claim'::text,
        false,
        null::timestamptz;
    return;
  end if;

  v_import_groups_hash :=
    encode(sha256(convert_to(p_import_groups::text, 'UTF8')), 'hex');

  select claim.*
  into v_claim
  from public.homepage_demo_claims as claim
  where claim.claim_token_hash = p_claim_token_hash
  for update of claim;

  if not found then
    return query
      select
        'invalid_claim'::text,
        false,
        null::timestamptz;
    return;
  end if;

  v_now := clock_timestamp();

  if v_claim.status = 'claimed' then
    if v_claim.claimed_by_user_id is not distinct from p_authenticated_user_id
      and v_claim.saved_project_id is not null
      and v_claim.claimed_at is not null then
      return query
        select
          'already_claimed'::text,
          false,
          null::timestamptz;
      return;
    end if;

    return query
      select
        'invalid_claim'::text,
        false,
        null::timestamptz;
    return;
  end if;

  if v_claim.status = 'expired' then
    return query
      select
        'expired'::text,
        false,
        null::timestamptz;
    return;
  end if;

  if v_claim.status <> 'pending'
    or v_claim.trial_id is null
    or v_claim.draft_id is null then
    return query
      select
        'invalid_claim'::text,
        false,
        null::timestamptz;
    return;
  end if;

  if v_claim.expires_at <= v_now then
    return query
      select
        'expired'::text,
        false,
        null::timestamptz;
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
        'invalid_claim'::text,
        false,
        null::timestamptz;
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
        'invalid_claim'::text,
        false,
        null::timestamptz;
    return;
  end if;

  v_now := clock_timestamp();

  if v_trial.expires_at <= v_now
    or v_draft.expires_at <= v_now then
    return query
      select
        'expired'::text,
        false,
        null::timestamptz;
    return;
  end if;

  if v_trial.public_token_hash is distinct from v_claim.public_token_hash
    or v_trial.session_token_hash is distinct from v_claim.session_token_hash
    or v_draft.trial_id is distinct from v_trial.id
    or v_trial.input_type is null or v_trial.input_type not in ('text', 'image')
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
        'invalid_claim'::text,
        false,
        null::timestamptz;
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
    v_now := clock_timestamp();

    if v_claim.expires_at <= v_now then
      return query
        select
          'expired'::text,
          false,
          null::timestamptz;
      return;
    end if;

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
      and v_authority.authority_token_hash is not distinct from p_existing_authority_token_hash then
      return query
        select
          'authority_reused'::text,
          false,
          v_authority.expires_at;
      return;
    else
      return query
        select
          'authority_in_progress'::text,
          false,
          null::timestamptz;
      return;
    end if;
  end if;

  v_now := clock_timestamp();

  v_authority_expires_at :=
    least(v_claim.expires_at, v_now + interval '5 minutes');

  if v_authority_expires_at <= v_now then
    return query
      select
        'expired'::text,
        false,
        null::timestamptz;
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
    select
      'authority_prepared'::text,
      true,
      v_authority_expires_at;
end;
$function$;

REVOKE ALL ON FUNCTION public.prepare_homepage_demo_duplicate_override(text, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_homepage_demo_duplicate_override(text, uuid, text, text, text, jsonb) TO service_role;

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
    or v_trial.input_type is null or v_trial.input_type not in ('text', 'image')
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

CREATE OR REPLACE FUNCTION public.claim_homepage_demo_project_with_duplicate_override(p_claim_token_hash text, p_authenticated_user_id uuid, p_authority_token_hash text, p_request_hash text, p_import_groups jsonb)
 RETURNS TABLE(outcome text, saved_project_id uuid, created boolean)
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_now timestamptz;
  v_claim public.homepage_demo_claims%rowtype;
  v_authority public.homepage_demo_duplicate_override_authorities%rowtype;
  v_import_groups_hash text;
  v_save_outcome text;
  v_saved_project_id uuid;
  v_created boolean;
  v_row_count integer;
begin
  if p_claim_token_hash is null
    or p_claim_token_hash !~ '^[0-9a-f]{64}$'
    or p_authenticated_user_id is null
    or p_authority_token_hash is null
    or p_authority_token_hash !~ '^[0-9a-f]{64}$'
    or p_request_hash is null
    or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_import_groups is null
    or jsonb_typeof(p_import_groups) is distinct from 'array'
    or jsonb_array_length(p_import_groups) <> 1 then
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

  v_import_groups_hash :=
    encode(sha256(convert_to(p_import_groups::text, 'UTF8')), 'hex');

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

  v_now := clock_timestamp();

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

  select authority.*
  into v_authority
  from public.homepage_demo_duplicate_override_authorities as authority
  where authority.authority_token_hash = p_authority_token_hash
  for update of authority;

  if not found then
    return query
      select
        'duplicate_authority_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  v_now := clock_timestamp();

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
      select
        'duplicate_authority_expired'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_authority.status = 'expired' then
    return query
      select
        'duplicate_authority_expired'::text,
        null::uuid,
        false;
    return;
  end if;

  if v_authority.claim_id is distinct from v_claim.id
    or v_authority.authenticated_user_id is distinct from p_authenticated_user_id
    or v_authority.status is distinct from 'pending'
    or v_authority.consumed_at is not null
    or v_authority.request_hash is distinct from p_request_hash
    or v_authority.import_groups_hash is distinct from v_import_groups_hash then
    return query
      select
        'duplicate_authority_unavailable'::text,
        null::uuid,
        false;
    return;
  end if;

  select save_result.outcome,
         save_result.saved_project_id,
         save_result.created
  into v_save_outcome,
       v_saved_project_id,
       v_created
  from public.claim_homepage_demo_project(
    p_claim_token_hash,
    p_authenticated_user_id,
    p_request_hash,
    p_import_groups,
    true
  ) as save_result;

  if not found then
    return query
      select
        'invalid_claim'::text,
        null::uuid,
        false;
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

  return query
    select
      v_save_outcome,
      v_saved_project_id,
      v_created;
end;
$function$;

REVOKE ALL ON FUNCTION public.claim_homepage_demo_project_with_duplicate_override(text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_homepage_demo_project_with_duplicate_override(text, uuid, text, text, jsonb) TO service_role;

-- Unchanged v2 wrapper delegates to the locked claim above. Reassert its ACL.
REVOKE ALL ON FUNCTION public.claim_homepage_demo_project_with_duplicate_override_v2(text, text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_homepage_demo_project_with_duplicate_override_v2(text, text, uuid, text, text, jsonb) TO service_role;
