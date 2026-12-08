-- Bring older projects into line with the task-progress trigger.
update public.projects as project
set status = 'In Progress', updated_at = now()
where project.deleted_at is null
  and project.is_archived is not true
  and regexp_replace(lower(btrim(project.status)), '[[:space:]_-]+', ' ', 'g') in ('new', 'not started')
  and exists (
    select 1
    from public.tasks as task
    where task.project_id = project.id
      and task.user_id = project.user_id
      and task.deleted_at is null
      and task.is_archived is not true
      and regexp_replace(lower(btrim(task.status)), '[[:space:]_-]+', ' ', 'g')
        in ('in progress', 'working', 'done', 'complete', 'completed')
  );
