-- Keep the existing single-task, bulk, and reviewed update transactions intact.
-- Their legacy completion call remains compatible and now has no side effects.
create or replace function public.reconcile_project_completion(
  p_project_id uuid, p_user_id uuid, p_now timestamptz
)
returns boolean
language sql
security invoker
set search_path = pg_catalog
as $$
  select false;
$$;

comment on function public.reconcile_project_completion(uuid, uuid, timestamptz)
is 'Compatibility for existing transactions. Completing a project requires an explicit owner action.';

create function public.promote_project_for_task_progress()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_owner_id uuid := auth.uid();
  v_new_status text := regexp_replace(lower(btrim(new.status)), '[[:space:]_-]+', ' ', 'g');
begin
  if v_owner_id is null or new.user_id is distinct from v_owner_id
    or new.project_id is null or new.deleted_at is not null
    or new.is_archived is true
    or v_new_status is null
    or v_new_status not in ('in progress', 'working', 'done', 'complete', 'completed')
  then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if v_new_status is not distinct from regexp_replace(lower(btrim(old.status)), '[[:space:]_-]+', ' ', 'g') then
      return new;
    end if;
  end if;

  -- The task RPCs already lock the owner’s project before touching its tasks.
  -- Recheck the target status in the write, including for other authenticated inserts.
  update public.projects as project
  set status = 'In Progress', updated_at = now()
  where project.id = new.project_id
    and project.user_id = v_owner_id
    and project.deleted_at is null
    and project.is_archived is not true
    and regexp_replace(lower(btrim(project.status)), '[[:space:]_-]+', ' ', 'g') in ('new', 'not started');

  return new;
end;
$$;

revoke all on function public.promote_project_for_task_progress() from public, anon, authenticated, service_role;

create trigger tasks_promote_project_for_progress
after insert or update of status on public.tasks
for each row execute function public.promote_project_for_task_progress();
