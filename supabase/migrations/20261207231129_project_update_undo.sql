-- The prior application RPC remains available to existing deployments.
create schema if not exists text2task_private;
revoke all on schema text2task_private from public, anon, authenticated, service_role;

create table text2task_private.project_update_undo_batches (
  update_id uuid primary key references public.project_updates(id) on delete cascade,
  project_before jsonb not null,
  project_after jsonb not null,
  client_before jsonb,
  client_after jsonb,
  task_changes jsonb not null,
  undone_at timestamptz
);
alter table text2task_private.project_update_undo_batches enable row level security;
revoke all on table text2task_private.project_update_undo_batches from public, anon, authenticated, service_role;

create function public.apply_project_update_with_undo(
  p_update_id uuid, p_apply_attempt_id uuid, p_accepted_item_ids uuid[],
  p_rejected_item_ids uuid[], p_edited_items jsonb, p_apply_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  v_owner uuid := auth.uid();
  v_update public.project_updates%rowtype;
  v_project public.projects%rowtype;
  v_project_after jsonb;
  v_client_before jsonb;
  v_client_after jsonb;
  v_tasks_before jsonb;
  v_tasks jsonb;
  v_result jsonb;
begin
  select u.* into v_update from public.project_updates u
    where u.id = p_update_id and u.user_id = v_owner and v_owner is not null
    for update;
  if not found then raise exception 'PROJECT_UPDATE_NOT_FOUND' using errcode = 'P0001'; end if;
  if v_update.status <> 'applying' or v_update.apply_attempt_id is distinct from p_apply_attempt_id then
    raise exception 'APPLY_ATTEMPT_MISMATCH' using errcode = 'P0001';
  end if;

  select p.* into v_project from public.projects p
    where p.id = v_update.project_id and p.user_id = v_owner and p.deleted_at is null
    for update;
  if not found then raise exception 'PROJECT_NOT_FOUND' using errcode = 'P0001'; end if;

  select to_jsonb(c) into v_client_before from public.clients c
    where c.id = v_project.client_id and c.user_id = v_owner for update;
  select coalesce(jsonb_object_agg(locked.id, to_jsonb(locked) - 'raw_input'), '{}'::jsonb)
    into v_tasks_before from (
      select t.* from public.tasks t
      where t.project_id = v_project.id and t.user_id = v_owner and t.deleted_at is null
      order by t.id for update
    ) locked;

  -- Use the same apply transaction, including its ownership, item validation and budget CAS checks.
  v_result := public.apply_project_update_budget_transaction(
    p_update_id, p_apply_attempt_id, p_accepted_item_ids, p_rejected_item_ids, p_edited_items, p_apply_payload
  );
  if coalesce(cardinality(p_accepted_item_ids), 0) = 0 then return v_result; end if;

  select to_jsonb(p) - 'raw_input' into v_project_after from public.projects p
    where p.id = v_project.id and p.user_id = v_owner;
  select to_jsonb(c) into v_client_after from public.clients c
    where c.id = v_project.client_id and c.user_id = v_owner;
  select coalesce(jsonb_agg(jsonb_build_object('id', changed.id, 'before', v_tasks_before->changed.id::text,
    'after', changed.current_row) order by changed.id), '[]'::jsonb)
    into v_tasks from (
      select t.id, to_jsonb(t) - 'raw_input' as current_row from public.tasks t
      where t.project_id = v_project.id and t.user_id = v_owner and t.deleted_at is null
    ) changed where changed.current_row is distinct from v_tasks_before->changed.id::text;

  insert into text2task_private.project_update_undo_batches
    (update_id, project_before, project_after, client_before, client_after, task_changes)
  values (p_update_id, to_jsonb(v_project) - 'raw_input', v_project_after, v_client_before, v_client_after, v_tasks);
  return v_result || jsonb_build_object('undoAvailable', true);
end;
$$;

create function public.undo_project_update(p_update_id uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  v_owner uuid := auth.uid();
  v_now timestamptz := now();
  v_update public.project_updates%rowtype;
  v_batch text2task_private.project_update_undo_batches%rowtype;
  v_project public.projects%rowtype;
  v_previous_project public.projects%rowtype;
  v_client public.clients%rowtype;
  v_previous_client public.clients%rowtype;
  v_task public.tasks%rowtype;
  v_previous_task public.tasks%rowtype;
  v_change jsonb;
  v_task_id bigint;
begin
  select u.* into v_update from public.project_updates u
    where u.id = p_update_id and u.user_id = v_owner and v_owner is not null
    for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  select b.* into v_batch from text2task_private.project_update_undo_batches b
    where b.update_id = p_update_id;
  if not found or v_update.status <> 'applied' then return jsonb_build_object('status', 'unavailable'); end if;
  if v_batch.undone_at is not null then return jsonb_build_object('status', 'undone'); end if;

  select p.* into v_project from public.projects p
    where p.id = v_update.project_id and p.user_id = v_owner and p.deleted_at is null
    for update;
  if not found or (to_jsonb(v_project) - 'raw_input') is distinct from v_batch.project_after then
    return jsonb_build_object('status', 'project_changed');
  end if;

  if v_batch.client_before is distinct from v_batch.client_after then
    select c.* into v_client from public.clients c
      where c.id = v_project.client_id and c.user_id = v_owner for update;
    if not found or to_jsonb(v_client) is distinct from v_batch.client_after then
      return jsonb_build_object('status', 'client_changed');
    end if;
  end if;

  -- Validate the entire batch before writing. The row locks also serialize FK dependents.
  for v_change in select value from jsonb_array_elements(v_batch.task_changes)
  loop
    v_task_id := (v_change->>'id')::bigint;
    select t.* into v_task from public.tasks t
      where t.id = v_task_id and t.project_id = v_project.id and t.user_id = v_owner
      for update;
    if not found or (to_jsonb(v_task) - 'raw_input') is distinct from v_change->'after' then
      return jsonb_build_object('status', 'task_changed');
    end if;
    if v_change->'before' = 'null'::jsonb and (
      exists (select 1 from public.task_resources r where r.task_id = v_task_id)
      or exists (select 1 from public.share_link_tasks l where l.subtask_id = v_task_id)
      or exists (select 1 from public.project_update_items i
        where i.target_task_id = v_task_id and i.project_update_id <> p_update_id)
      or exists (select 1 from public.project_timeline_events e
        where e.target_task_id = v_task_id and e.source_update_id is distinct from p_update_id)
      or exists (select 1 from public.share_message_conversions c
        where c.target_task_id = v_task_id and c.project_update_id is distinct from p_update_id)
    ) then
      return jsonb_build_object('status', 'task_has_later_work');
    end if;
  end loop;

  for v_change in select value from jsonb_array_elements(v_batch.task_changes)
  loop
    v_task_id := (v_change->>'id')::bigint;
    if v_change->'before' = 'null'::jsonb then
      update public.tasks set deleted_at = v_now, updated_at = v_now
      where id = v_task_id and user_id = v_owner and project_id = v_project.id;
    else
      v_previous_task := jsonb_populate_record(null::public.tasks, v_change->'before');
      update public.tasks set
        task_title = v_previous_task.task_title, client_name = v_previous_task.client_name,
        contact_name = v_previous_task.contact_name, amount = v_previous_task.amount,
        amount_value = v_previous_task.amount_value, currency_code = v_previous_task.currency_code,
        deadline_text = v_previous_task.deadline_text, deadline_date = v_previous_task.deadline_date,
        priority = v_previous_task.priority, status = v_previous_task.status,
        completed_at = v_previous_task.completed_at, updated_at = v_now
      where id = v_task_id and user_id = v_owner and project_id = v_project.id;
    end if;
  end loop;

  if v_batch.client_before is distinct from v_batch.client_after then
    v_previous_client := jsonb_populate_record(null::public.clients, v_batch.client_before);
    update public.clients set
      name = v_previous_client.name, contact_name = v_previous_client.contact_name,
      phone = v_previous_client.phone, email = v_previous_client.email, notes = v_previous_client.notes
    where id = v_project.client_id and user_id = v_owner;
  end if;

  -- Restore the project last because task status changes can promote its status.
  v_previous_project := jsonb_populate_record(null::public.projects, v_batch.project_before);
  update public.projects set
    client_name = v_previous_project.client_name, contact_name = v_previous_project.contact_name,
    amount = v_previous_project.amount, amount_value = v_previous_project.amount_value,
    currency_code = v_previous_project.currency_code, deadline_text = v_previous_project.deadline_text,
    deadline_date = v_previous_project.deadline_date, priority = v_previous_project.priority,
    priority_source = v_previous_project.priority_source, status = v_previous_project.status,
    completed_at = v_previous_project.completed_at, updated_at = v_now
  where id = v_project.id and user_id = v_owner;

  update text2task_private.project_update_undo_batches set undone_at = v_now where update_id = p_update_id;
  insert into public.project_timeline_events
    (user_id, project_id, event_type, event_title, event_summary, source_update_id)
  values (v_owner, v_project.id, 'manual_edit', 'Client update undone', 'The owner restored the previous values.', p_update_id);
  return jsonb_build_object('status', 'undone');
end;
$$;

revoke all on function public.apply_project_update_with_undo(uuid, uuid, uuid[], uuid[], jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.apply_project_update_with_undo(uuid, uuid, uuid[], uuid[], jsonb, jsonb)
  to authenticated;
revoke all on function public.undo_project_update(uuid) from public, anon, authenticated, service_role;
grant execute on function public.undo_project_update(uuid) to authenticated;
