-- Private checkpoints persist only while a deletion is in flight.
create table text2task_private.account_deletion_jobs (
  owner_id uuid primary key,
  operation_id uuid not null unique default gen_random_uuid(),
  lease_token uuid,
  lease_until timestamptz,
  updated_at timestamptz not null default now(),
  billing_confirmed boolean not null default false,
  confirmed_subscription_id text
);
create table text2task_private.account_deletion_audit (
  operation_id uuid not null,
  stage text not null check (stage in ('requested', 'billing_confirmed', 'retry_required', 'completed')),
  occurred_at timestamptz not null default now(),
  primary key (operation_id, stage)
);
create table text2task_private.deleted_account_credit_receipts (
  provider_order_id text primary key,
  provider_transaction_id text,
  pack text not null check (pack in ('credits_100', 'credits_300')),
  purchased_at timestamptz not null,
  status text not null check (status in ('active', 'refunded'))
);
alter table text2task_private.account_deletion_jobs enable row level security;
alter table text2task_private.account_deletion_audit enable row level security;
alter table text2task_private.deleted_account_credit_receipts enable row level security;
revoke all on table text2task_private.account_deletion_jobs,
  text2task_private.account_deletion_audit, text2task_private.deleted_account_credit_receipts
  from public, anon, authenticated, service_role;

create function text2task_private.deletion_billing_identity(p_owner uuid)
returns table(subscription_id text, customer_id text, needs_subscription boolean)
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(nullif(btrim(profile.creem_subscription_id), ''), nullif(btrim(billing.provider_subscription_id), '')),
    coalesce(nullif(btrim(profile.creem_customer_id), ''), nullif(btrim(billing.provider_customer_id), '')),
    coalesce(profile.plan = 'pro' or profile.subscription_status in
      ('active', 'paid', 'trialing', 'paused', 'scheduled_cancel', 'unpaid'), false)
  from auth.users as account
  left join public.users as profile on profile.id = account.id
  left join public.billing_subscriptions as billing on billing.user_id = account.id and billing.provider = 'creem'
  where account.id = p_owner;
$$;
revoke all on function text2task_private.deletion_billing_identity(uuid) from public, anon, authenticated, service_role;

-- The route supplies its verified auth user. The lease serializes workers
-- and can be recovered after process termination.
create function public.claim_account_deletion(p_owner uuid, p_lease uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  job text2task_private.account_deletion_jobs%rowtype;
  identity record;
begin
  if p_owner is null or p_lease is null then raise exception 'Invalid deletion claim'; end if;
  perform 1 from auth.users where id = p_owner for update;
  if not found then return jsonb_build_object('state', 'completed'); end if;
  if exists (
    select 1 from public.billing_checkout_attempts
    where user_id = p_owner and expires_at > now()
      and status in ('creating', 'checkout_created')
  ) then
    return jsonb_build_object('state', 'checkout_pending');
  end if;

  insert into text2task_private.account_deletion_jobs(owner_id) values (p_owner)
  on conflict (owner_id) do nothing;
  update text2task_private.account_deletion_jobs
  set lease_token = p_lease, lease_until = clock_timestamp() + interval '120 seconds', updated_at = now()
  where owner_id = p_owner and (lease_until is null or lease_until <= clock_timestamp())
  returning * into job;
  if not found then return jsonb_build_object('state', 'busy'); end if;

  insert into text2task_private.account_deletion_audit(operation_id, stage)
  values (job.operation_id, 'requested') on conflict do nothing;
  select * into identity from text2task_private.deletion_billing_identity(p_owner);

  return jsonb_build_object(
    'state', 'claimed',
    'subscriptionId', identity.subscription_id,
    'customerId', identity.customer_id,
    'needsSubscription', identity.needs_subscription and identity.subscription_id is null,
    'billingConfirmed', job.billing_confirmed and job.confirmed_subscription_id is not distinct from identity.subscription_id
  );
end;
$$;

create function public.confirm_account_deletion_billing(p_owner uuid, p_lease uuid, p_subscription text)
returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  operation uuid;
begin
  update text2task_private.account_deletion_jobs as job
  set billing_confirmed = true, confirmed_subscription_id = p_subscription
  where owner_id = p_owner and lease_token = p_lease and lease_until > clock_timestamp()
    and exists (select 1 from text2task_private.deletion_billing_identity(p_owner) as profile
      where profile.subscription_id is not distinct from p_subscription
        and (not profile.needs_subscription or profile.subscription_id is not null))
  returning operation_id into operation;
  if not found then return false; end if;
  insert into text2task_private.account_deletion_audit(operation_id, stage)
  values (operation, 'billing_confirmed') on conflict do nothing;
  return true;
end;
$$;

-- Storage object bytes are erased only through the Storage API. This
-- allowlisted batch also catches uploaded objects orphaned from metadata.
create function public.list_account_deletion_objects(p_owner uuid, p_lease uuid)
returns table(name text)
language sql security definer set search_path = pg_catalog, pg_temp
as $$
  select file.name from storage.objects as file
  where file.bucket_id = 'task-resources' and split_part(file.name, '/', 1) = p_owner::text
    and exists (
      select 1 from text2task_private.account_deletion_jobs as job
      join text2task_private.deletion_billing_identity(p_owner) as profile
        on job.confirmed_subscription_id is not distinct from profile.subscription_id
      where job.owner_id = p_owner and job.lease_token = p_lease
        and job.lease_until > clock_timestamp() and job.billing_confirmed
        and (not profile.needs_subscription or profile.subscription_id is not null)
    )
  order by file.name
  limit 100;
$$;

create function public.release_account_deletion(p_owner uuid, p_lease uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  operation uuid;
begin
  update text2task_private.account_deletion_jobs
  set lease_token = null, lease_until = null, updated_at = now()
  where owner_id = p_owner and lease_token = p_lease
  returning operation_id into operation;
  if found then
    insert into text2task_private.account_deletion_audit(operation_id, stage)
    values (operation, 'retry_required') on conflict do nothing;
  end if;
end;
$$;

create function public.finish_account_deletion(p_owner uuid, p_lease uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  job text2task_private.account_deletion_jobs%rowtype;
begin
  perform 1 from auth.users where id = p_owner for update;
  if not found then return false; end if;
  select * into job from text2task_private.account_deletion_jobs
  where owner_id = p_owner and lease_token = p_lease and lease_until > clock_timestamp()
    and billing_confirmed for update;
  if not found or not exists (
    select 1 from text2task_private.deletion_billing_identity(p_owner) as profile
    where profile.subscription_id is not distinct from job.confirmed_subscription_id
      and (not profile.needs_subscription or profile.subscription_id is not null)
  ) then return false; end if;
  if exists (
    select 1 from storage.objects as file
    where file.owner_id = p_owner::text
      or (file.bucket_id = 'task-resources' and split_part(file.name, '/', 1) = p_owner::text)
  ) then return false; end if;

  insert into text2task_private.deleted_account_credit_receipts
    (provider_order_id, provider_transaction_id, pack, purchased_at, status)
  select creem_order_id, creem_transaction_id, pack, purchased_at, status
  from public.ai_credit_grants where user_id = p_owner
  on conflict (provider_order_id) do nothing;

  update public.creem_webhook_events set
    internal_user_id_candidate = case when internal_user_id_candidate = p_owner then null else internal_user_id_candidate end,
    resolved_user_id = case when resolved_user_id = p_owner then null else resolved_user_id end
  where internal_user_id_candidate = p_owner or resolved_user_id = p_owner;
  delete from public.analytics_events where user_id = p_owner;
  delete from public.homepage_demo_claims where claimed_by_user_id = p_owner;
  delete from public.users where id = p_owner;
  -- Erase Auth plus all FK-owned workspace rows in the same transaction
  -- that records completion. The ledger cannot claim a partial erase.
  delete from auth.users where id = p_owner;
  insert into text2task_private.account_deletion_audit(operation_id, stage)
  values (job.operation_id, 'completed');
  delete from text2task_private.account_deletion_jobs where owner_id = p_owner;
  return true;
end;
$$;

-- Prevent new uploads and checkouts from crossing the deletion boundary.
create function text2task_private.guard_account_deletion_writes()
returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  owner uuid;
begin
  if tg_table_schema = 'storage' then
    if new.bucket_id <> 'task-resources' then return new; end if;
    if split_part(new.name, '/', 1) !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return new; end if;
    owner := split_part(new.name, '/', 1)::uuid;
  else
    owner := new.user_id;
  end if;
  perform 1 from auth.users where id = owner for key share;
  if not found or exists (select 1 from text2task_private.account_deletion_jobs where owner_id = owner) then
    raise exception using errcode = '55000', message = 'Account unavailable for new purchases or uploads';
  end if;
  return new;
end;
$$;
revoke all on function text2task_private.guard_account_deletion_writes() from public, anon, authenticated, service_role;
create trigger account_deletion_storage_guard before insert or update of name, bucket_id
  on storage.objects for each row execute function text2task_private.guard_account_deletion_writes();
create trigger account_deletion_checkout_guard before insert
  on public.billing_checkout_attempts for each row execute function text2task_private.guard_account_deletion_writes();

revoke all on function public.claim_account_deletion(uuid, uuid),
  public.confirm_account_deletion_billing(uuid, uuid, text), public.list_account_deletion_objects(uuid, uuid),
  public.release_account_deletion(uuid, uuid), public.finish_account_deletion(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_account_deletion(uuid, uuid),
  public.confirm_account_deletion_billing(uuid, uuid, text), public.list_account_deletion_objects(uuid, uuid),
  public.release_account_deletion(uuid, uuid), public.finish_account_deletion(uuid, uuid)
  to service_role;

-- Hosted pg_cron runs as the migration owner, with no API role access.
-- Abandoned jobs may be started again by their still-authenticated owner.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('text2task-expire-account-deletion-records', '38 3 * * *', $job$
      delete from text2task_private.account_deletion_jobs
      where updated_at < now() - interval '30 days'
        and (lease_until is null or lease_until <= now());
      delete from text2task_private.account_deletion_audit
      where occurred_at < now() - interval '90 days';
      delete from text2task_private.deleted_account_credit_receipts
      where purchased_at < now() - interval '7 years';
    $job$);
  end if;
end;
$$;
