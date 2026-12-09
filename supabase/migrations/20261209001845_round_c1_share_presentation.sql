-- Extend owner publication settings without widening existing defaults.
alter table public.project_share_links
  add column budget_visible boolean not null default false,
  add column updates_visible boolean not null default true,
  add column tasks_visible boolean not null default true,
  add column files_visible boolean not null default true,
  add column owner_display_name text,
  add constraint project_share_links_owner_display_name_check
    check (owner_display_name is null or (char_length(owner_display_name) <= 120 and btrim(owner_display_name) <> ''));

-- Explicitly allow the columns used by owner reads under existing RLS.
revoke select on table public.project_share_links from authenticated;
grant select (
  id, user_id, project_id, public_id, secret_digest, secret_digest_version, state, expires_at,
  comments_enabled, client_facing_subtitle, content_direction, configuration_version,
  last_viewed_at, view_count, pin_hash, pin_salt, pin_hash_version, pin_scrypt_n,
  pin_scrypt_r, pin_scrypt_p, pin_key_length, created_at, updated_at, activated_at,
  disabled_at, rotated_at, revoked_at, title_visible, status_visible, target_date_visible,
  access_epoch, pin_epoch, budget_visible, updates_visible, tasks_visible, files_visible, owner_display_name
) on public.project_share_links to authenticated;

create or replace function public.save_share_configuration(
  p_link_id uuid,
  p_settings jsonb,
  p_tasks jsonb,
  p_resources jsonb,
  p_publish_update jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();

  v_project_id uuid;
  v_link_user_id uuid;
  v_locked_project_id uuid;
  v_project_deleted_at timestamptz;
  v_project_is_archived boolean;

  v_link_state text;
  v_link_configuration_version integer;
  v_new_configuration_version integer;
  v_old_comments_enabled boolean;
  v_old_client_facing_subtitle text;
  v_old_content_direction text;
  v_old_title_visible boolean;
  v_old_status_visible boolean;
  v_old_target_date_visible boolean;

  v_has_comments_enabled boolean := false;
  v_comments_enabled boolean;
  v_has_client_facing_subtitle boolean := false;
  v_client_facing_subtitle text;
  v_has_content_direction boolean := false;
  v_content_direction text;
  v_has_title_visible boolean := false;
  v_title_visible boolean;
  v_has_status_visible boolean := false;
  v_status_visible boolean;
  v_has_target_date_visible boolean := false;
  v_target_date_visible boolean;
  v_old_budget_visible boolean;
  v_has_budget_visible boolean := false;
  v_budget_visible boolean;
  v_old_updates_visible boolean;
  v_has_updates_visible boolean := false;
  v_updates_visible boolean;
  v_old_owner_display_name text;
  v_has_owner_display_name boolean := false;
  v_owner_display_name text;
  v_old_tasks_visible boolean;
  v_old_files_visible boolean;
  v_has_tasks_visible boolean;
  v_has_files_visible boolean;
  v_tasks_visible boolean;
  v_files_visible boolean;
  v_settings_changed boolean := false;
  v_content_changed boolean := false;
  v_affected_count bigint;

  v_task_item jsonb;
  v_task_id bigint;
  v_task_ids bigint[] := array[]::bigint[];
  v_task_public_groups text[] := array[]::text[];
  v_task_waiting_flags boolean[] := array[]::boolean[];
  v_task_display_orders integer[] := array[]::integer[];
  v_result_task_ids jsonb;

  v_resource_item jsonb;
  v_resource_id uuid;
  v_resource_label text;
  v_resource_ids uuid[] := array[]::uuid[];
  v_resource_labels text[] := array[]::text[];
  v_resource_can_download_flags boolean[] := array[]::boolean[];
  v_resource_display_orders integer[] := array[]::integer[];
  v_result_resource_ids jsonb;

  v_publish_body text;
  v_next_version integer;
  v_publish_inserted_count integer;
  v_current_update_version integer;
  v_current_update_published_at timestamptz;
begin
  if v_user_id is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;

  if p_link_id is null then
    raise exception using errcode = 'P0001', message = 'SHARE_LINK_NOT_FOUND';
  end if;

  -- =======================================================
  -- Shape/type/bounds validation for every supplied group.
  -- Pure JSON parsing, no database dependency, so it happens before any
  -- lock or write -- "validate all supplied groups before applying any
  -- write whenever practical".
  -- =======================================================

  -- ---------------- settings ----------------
  if p_settings is not null then
    if jsonb_typeof(p_settings) <> 'object' then
      raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
    end if;

    if (
      p_settings
        - 'commentsEnabled' - 'clientFacingSubtitle' - 'contentDirection'
        - 'budgetVisible' - 'updatesVisible' - 'ownerDisplayName' - 'titleVisible' - 'statusVisible' - 'targetDateVisible'
        - 'tasksVisible' - 'filesVisible'
    ) <> '{}'::jsonb then
      raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
    end if;

    if p_settings = '{}'::jsonb then
      raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
    end if;

    v_has_comments_enabled := p_settings ? 'commentsEnabled';
    if v_has_comments_enabled then
      if jsonb_typeof(p_settings->'commentsEnabled') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_comments_enabled := (p_settings->>'commentsEnabled')::boolean;
    end if;

    v_has_client_facing_subtitle := p_settings ? 'clientFacingSubtitle';
    if v_has_client_facing_subtitle then
      if jsonb_typeof(p_settings->'clientFacingSubtitle') = 'null' then
        v_client_facing_subtitle := null;
      elsif jsonb_typeof(p_settings->'clientFacingSubtitle') = 'string' then
        v_client_facing_subtitle := p_settings->>'clientFacingSubtitle';

        -- Matches project_share_links_client_facing_subtitle_check
        -- exactly (202608030003): btrim length >= 1, raw length <= 200.
        -- The value is stored exactly as submitted, never trimmed.
        if char_length(v_client_facing_subtitle) > 200
          or char_length(btrim(v_client_facing_subtitle)) < 1 then
          raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
        end if;
      else
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
    end if;

    v_has_content_direction := p_settings ? 'contentDirection';
    if v_has_content_direction then
      if jsonb_typeof(p_settings->'contentDirection') <> 'string'
        or (p_settings->>'contentDirection') not in ('auto', 'ltr', 'rtl') then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_content_direction := p_settings->>'contentDirection';
    end if;

    -- Phase 1C: durable publication-intent flags. Same has-key/strict-
    -- boolean-type validation pattern as commentsEnabled above -- no
    -- coercion of "true"/"false" strings, 0/1, or any other truthy value.
    v_has_title_visible := p_settings ? 'titleVisible';
    if v_has_title_visible then
      if jsonb_typeof(p_settings->'titleVisible') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_title_visible := (p_settings->>'titleVisible')::boolean;
    end if;

    v_has_status_visible := p_settings ? 'statusVisible';
    if v_has_status_visible then
      if jsonb_typeof(p_settings->'statusVisible') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_status_visible := (p_settings->>'statusVisible')::boolean;
    end if;

    v_has_target_date_visible := p_settings ? 'targetDateVisible';
    if v_has_target_date_visible then
      if jsonb_typeof(p_settings->'targetDateVisible') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_target_date_visible := (p_settings->>'targetDateVisible')::boolean;
    end if;
    v_has_budget_visible := p_settings ? 'budgetVisible';
    if v_has_budget_visible then
      if jsonb_typeof(p_settings->'budgetVisible') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_budget_visible := (p_settings->>'budgetVisible')::boolean;
    end if;
    v_has_updates_visible := p_settings ? 'updatesVisible';
    if v_has_updates_visible then
      if jsonb_typeof(p_settings->'updatesVisible') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_updates_visible := (p_settings->>'updatesVisible')::boolean;
    end if;
    v_has_owner_display_name := p_settings ? 'ownerDisplayName';
    if v_has_owner_display_name then
      if jsonb_typeof(p_settings->'ownerDisplayName') not in ('null', 'string')
        or (jsonb_typeof(p_settings->'ownerDisplayName') = 'string' and
            (char_length(p_settings->>'ownerDisplayName') > 120 or btrim(p_settings->>'ownerDisplayName') = '')) then
        raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
      end if;
      v_owner_display_name := (p_settings->>'ownerDisplayName')::text;
    end if;
    v_has_tasks_visible := p_settings ? 'tasksVisible';
    v_has_files_visible := p_settings ? 'filesVisible';
    if (v_has_tasks_visible and jsonb_typeof(p_settings->'tasksVisible') <> 'boolean')
      or (v_has_files_visible and jsonb_typeof(p_settings->'filesVisible') <> 'boolean') then
      raise exception using errcode = 'P0001', message = 'INVALID_SETTINGS';
    end if;
    v_tasks_visible := (p_settings->>'tasksVisible')::boolean;
    v_files_visible := (p_settings->>'filesVisible')::boolean;
  end if;

  -- ---------------- tasks ----------------
  if p_tasks is not null then
    if jsonb_typeof(p_tasks) <> 'array' then
      raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
    end if;

    if jsonb_array_length(p_tasks) > 500 then
      raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
    end if;

    for v_task_item in select * from jsonb_array_elements(p_tasks) loop
      if jsonb_typeof(v_task_item) <> 'object' then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      if (
        v_task_item
          - 'subtaskId' - 'publicGroup'
          - 'waitingForClientFeedback' - 'displayOrder'
      ) <> '{}'::jsonb then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      if not (
        v_task_item ? 'subtaskId'
        and v_task_item ? 'publicGroup'
        and v_task_item ? 'waitingForClientFeedback'
        and v_task_item ? 'displayOrder'
      ) then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      -- Canonical positive decimal string (/^[1-9][0-9]*$/), matching
      -- lib/share/share-contracts.ts's canonicalSubtaskIdSchema exactly.
      -- Cast to bigint only after this regex passes.
      if jsonb_typeof(v_task_item->'subtaskId') <> 'string'
        or (v_task_item->>'subtaskId') !~ '^[1-9][0-9]*$' then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      begin
        v_task_id := (v_task_item->>'subtaskId')::bigint;
      exception
        when others then
          raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end;

      if v_task_id = any(v_task_ids) then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      if jsonb_typeof(v_task_item->'publicGroup') <> 'string'
        or (v_task_item->>'publicGroup') not in (
          'in_progress', 'waiting_for_feedback', 'completed', 'coming_up'
        ) then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      if jsonb_typeof(v_task_item->'waitingForClientFeedback') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      -- Non-negative integer only, bounded to the delivered integer
      -- column's own accepted range (2147483647). The regex on the JSON
      -- number's own text representation rejects a fractional value (a
      -- decimal point is not a digit), a negative value (a leading '-'
      -- is not a digit), and exponent notation, all in one check. The
      -- upper-bound comparison casts through `numeric` -- which never
      -- overflows for a pure-digit string, unlike `bigint` -- so an
      -- oversized digit string a direct RPC caller supplies is rejected
      -- with this stable P0001 error rather than raising a native
      -- 22003 numeric-value-out-of-range error that would escape
      -- uncaught. Only after this bound is proven does the value ever
      -- reach an `::integer` cast.
      if jsonb_typeof(v_task_item->'displayOrder') <> 'number'
        or (v_task_item->>'displayOrder') !~ '^[0-9]+$'
        or (v_task_item->>'displayOrder')::numeric > 2147483647 then
        raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
      end if;

      v_task_ids := array_append(v_task_ids, v_task_id);
      v_task_public_groups :=
        array_append(v_task_public_groups, v_task_item->>'publicGroup');
      v_task_waiting_flags := array_append(
        v_task_waiting_flags,
        (v_task_item->>'waitingForClientFeedback')::boolean
      );
      v_task_display_orders := array_append(
        v_task_display_orders,
        (v_task_item->>'displayOrder')::integer
      );
    end loop;
  end if;

  -- ---------------- resources ----------------
  if p_resources is not null then
    if jsonb_typeof(p_resources) <> 'array' then
      raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
    end if;

    if jsonb_array_length(p_resources) > 500 then
      raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
    end if;

    for v_resource_item in select * from jsonb_array_elements(p_resources) loop
      if jsonb_typeof(v_resource_item) <> 'object' then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      if (
        v_resource_item
          - 'resourceId' - 'publicLabel' - 'canDownload' - 'displayOrder'
      ) <> '{}'::jsonb then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      if not (
        v_resource_item ? 'resourceId'
        and v_resource_item ? 'publicLabel'
        and v_resource_item ? 'canDownload'
        and v_resource_item ? 'displayOrder'
      ) then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      if jsonb_typeof(v_resource_item->'resourceId') <> 'string'
        or (v_resource_item->>'resourceId') !~
          '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      begin
        v_resource_id := lower(v_resource_item->>'resourceId')::uuid;
      exception
        when others then
          raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end;

      if v_resource_id = any(v_resource_ids) then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      if jsonb_typeof(v_resource_item->'publicLabel') <> 'string' then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      v_resource_label := v_resource_item->>'publicLabel';

      -- Matches share_link_resources_public_label_check exactly
      -- (202608030003): btrim length >= 1, raw length <= 120. Stored
      -- exactly as submitted, never trimmed.
      if char_length(v_resource_label) > 120
        or char_length(btrim(v_resource_label)) < 1 then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      if jsonb_typeof(v_resource_item->'canDownload') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      -- Same overflow-safe numeric bound as the task displayOrder check
      -- above -- see its comment for the full reasoning.
      if jsonb_typeof(v_resource_item->'displayOrder') <> 'number'
        or (v_resource_item->>'displayOrder') !~ '^[0-9]+$'
        or (v_resource_item->>'displayOrder')::numeric > 2147483647 then
        raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
      end if;

      v_resource_ids := array_append(v_resource_ids, v_resource_id);
      v_resource_labels := array_append(v_resource_labels, v_resource_label);
      v_resource_can_download_flags := array_append(
        v_resource_can_download_flags,
        (v_resource_item->>'canDownload')::boolean
      );
      v_resource_display_orders := array_append(
        v_resource_display_orders,
        (v_resource_item->>'displayOrder')::integer
      );
    end loop;
  end if;

  -- ---------------- publishUpdate ----------------
  if p_publish_update is not null then
    if jsonb_typeof(p_publish_update) <> 'object' then
      raise exception using errcode = 'P0001', message = 'INVALID_PUBLISH_UPDATE';
    end if;

    if (p_publish_update - 'body') <> '{}'::jsonb then
      raise exception using errcode = 'P0001', message = 'INVALID_PUBLISH_UPDATE';
    end if;

    if not (p_publish_update ? 'body') then
      raise exception using errcode = 'P0001', message = 'INVALID_PUBLISH_UPDATE';
    end if;

    if jsonb_typeof(p_publish_update->'body') <> 'string' then
      raise exception using errcode = 'P0001', message = 'INVALID_PUBLISH_UPDATE';
    end if;

    v_publish_body := p_publish_update->>'body';

    -- Matches share_link_updates_body_check exactly (202608030003):
    -- btrim length >= 1, raw length <= 5000. Stored exactly as
    -- submitted, never trimmed.
    if char_length(v_publish_body) > 5000
      or char_length(btrim(v_publish_body)) < 1 then
      raise exception using errcode = 'P0001', message = 'INVALID_PUBLISH_UPDATE';
    end if;
  end if;

  -- At least one group must be supplied. Defense in depth: the route's
  -- own Zod schema already enforces this at the HTTP boundary.
  if p_settings is null
    and p_tasks is null
    and p_resources is null
    and p_publish_update is null
  then
    raise exception using errcode = 'P0001', message = 'INVALID_CONFIGURATION';
  end if;

  -- =======================================================
  -- Ownership resolution and locking. Exact project-then-link order
  -- activate_share_link/reenable_share_link (202608060001) established:
  -- 1. Resolve the link's immutable project_id with a plain read.
  -- 2. Lock the owning project row FOR UPDATE first.
  -- 3. Lock the target link row FOR UPDATE.
  -- 4. Re-evaluate state only after both locks are held.
  -- =======================================================

  select link.project_id, link.user_id
    into v_project_id, v_link_user_id
    from public.project_share_links as link
    where link.id = p_link_id;

  if v_project_id is null or v_link_user_id <> v_user_id then
    raise exception using errcode = 'P0001', message = 'SHARE_LINK_NOT_FOUND';
  end if;

  select project.id, project.deleted_at, project.is_archived
    into v_locked_project_id, v_project_deleted_at, v_project_is_archived
    from public.projects as project
    where project.id = v_project_id
    for update;

  if v_locked_project_id is null or v_project_deleted_at is not null then
    raise exception using errcode = 'P0001', message = 'SHARE_LINK_NOT_FOUND';
  end if;

  if v_project_is_archived then
    raise exception using errcode = 'P0001', message = 'PROJECT_ARCHIVED';
  end if;

  select
      link.state,
      link.configuration_version,
      link.comments_enabled,
      link.client_facing_subtitle,
      link.content_direction,
      link.title_visible,
      link.status_visible,
      link.budget_visible,
      link.updates_visible,
      link.owner_display_name,
      link.tasks_visible,
      link.files_visible,
      link.target_date_visible
    into
      v_link_state,
      v_link_configuration_version,
      v_old_comments_enabled,
      v_old_client_facing_subtitle,
      v_old_content_direction,
      v_old_title_visible,
      v_old_status_visible,
      v_old_budget_visible,
      v_old_updates_visible,
      v_old_owner_display_name,
      v_old_tasks_visible,
      v_old_files_visible,
      v_old_target_date_visible
    from public.project_share_links as link
    where link.id = p_link_id and link.user_id = v_user_id
    for update;

  if v_link_state is null then
    raise exception using errcode = 'P0001', message = 'SHARE_LINK_NOT_FOUND';
  end if;

  if v_link_state = 'revoked' then
    raise exception using errcode = 'P0001', message = 'SHARE_LINK_REVOKED';
  end if;

  v_new_configuration_version := v_link_configuration_version;

  -- =======================================================
  -- Detect settings changes under the project and link locks. Settings
  -- and the version are written together after the content writes.
  -- =======================================================

  v_settings_changed :=
    p_settings is not null
    and (
      (v_has_comments_enabled
        and v_comments_enabled is distinct from v_old_comments_enabled)
      or (v_has_client_facing_subtitle
        and v_client_facing_subtitle is distinct from v_old_client_facing_subtitle)
      or (v_has_content_direction
        and v_content_direction is distinct from v_old_content_direction)
      or (v_has_title_visible
        and v_title_visible is distinct from v_old_title_visible)
      or (v_has_status_visible
        and v_status_visible is distinct from v_old_status_visible)
      or (v_has_budget_visible and v_budget_visible is distinct from v_old_budget_visible)
      or (v_has_updates_visible and v_updates_visible is distinct from v_old_updates_visible)
      or (v_has_owner_display_name and v_owner_display_name is distinct from v_old_owner_display_name)
      or (v_has_tasks_visible and v_tasks_visible is distinct from v_old_tasks_visible)
      or (v_has_files_visible and v_files_visible is distinct from v_old_files_visible)
      or (v_has_target_date_visible
        and v_target_date_visible is distinct from v_old_target_date_visible)
    );

  -- =======================================================
  -- Task-mapping sub-operation. Prevalidates every submitted task against
  -- the same owner/project-attribution rule
  -- enforce_share_link_task_integrity independently re-enforces as an
  -- unconditional second line of defense, then performs a deterministic
  -- set replacement: delete rows absent from the submitted set, then
  -- insert-or-update-on-conflict the submitted set. An empty array
  -- clears the mapping (the delete's own predicate is unconditionally
  -- true for every existing row when v_task_ids is empty).
  -- =======================================================

  if p_tasks is not null then
    if cardinality(v_task_ids) > 0 and exists (
      select 1
        from unnest(v_task_ids) as requested_id
        left join public.tasks as task
          on task.id = requested_id
        where task.id is null
          or task.user_id <> v_user_id
          or task.deleted_at is not null
          or task.project_id is distinct from v_project_id
    ) then
      raise exception using errcode = 'P0001', message = 'INVALID_TASKS';
    end if;

    delete from public.share_link_tasks
      where share_link_id = p_link_id
        and user_id = v_user_id
        and not (subtask_id = any(v_task_ids));
    get diagnostics v_affected_count = row_count;
    v_content_changed := v_content_changed or v_affected_count > 0;

    insert into public.share_link_tasks as existing_task (
      user_id,
      share_link_id,
      subtask_id,
      public_group,
      waiting_for_client_feedback,
      display_order
    )
    select
      v_user_id,
      p_link_id,
      t.subtask_id,
      t.public_group,
      t.waiting_for_client_feedback,
      t.display_order
    from unnest(
      v_task_ids, v_task_public_groups, v_task_waiting_flags, v_task_display_orders
    ) as t(subtask_id, public_group, waiting_for_client_feedback, display_order)
    on conflict (share_link_id, subtask_id) do update
      set
        public_group = excluded.public_group,
        waiting_for_client_feedback = excluded.waiting_for_client_feedback,
        display_order = excluded.display_order
      where (existing_task.public_group, existing_task.waiting_for_client_feedback, existing_task.display_order)
        is distinct from (excluded.public_group, excluded.waiting_for_client_feedback, excluded.display_order);
    get diagnostics v_affected_count = row_count;
    v_content_changed := v_content_changed or v_affected_count > 0;

    if (
      select count(*)
        from public.share_link_tasks
        where share_link_id = p_link_id and user_id = v_user_id
    ) <> cardinality(v_task_ids) then
      raise exception using errcode = 'P0001', message = 'TASK_SET_VERIFICATION_FAILED';
    end if;
  end if;

  -- =======================================================
  -- Resource-mapping sub-operation. Mirrors enforce_share_link_resource_
  -- integrity's own project-attribution rule (direct project_id match,
  -- or task_id-derived project match, with contradiction rejected and
  -- neither present rejected) as an independent prevalidation, then the
  -- same deterministic set-replacement pattern as tasks.
  -- =======================================================

  if p_resources is not null then
    if cardinality(v_resource_ids) > 0 and exists (
      select 1
        from unnest(v_resource_ids) as requested_id
        left join public.task_resources as resource
          on resource.id = requested_id
        left join public.tasks as resource_task
          on resource_task.id = resource.task_id
        where resource.id is null
          or resource.user_id <> v_user_id
          or (resource.project_id is null and resource.task_id is null)
          or (
            resource.project_id is not null
            and resource.project_id <> v_project_id
          )
          or (
            resource.task_id is not null
            and (
              resource_task.id is null
              or resource_task.user_id <> v_user_id
              or resource_task.project_id is distinct from v_project_id
              or (
                resource.project_id is not null
                and resource.project_id <> resource_task.project_id
              )
            )
          )
    ) then
      raise exception using errcode = 'P0001', message = 'INVALID_RESOURCES';
    end if;

    delete from public.share_link_resources
      where share_link_id = p_link_id
        and user_id = v_user_id
        and not (resource_id = any(v_resource_ids));
    get diagnostics v_affected_count = row_count;
    v_content_changed := v_content_changed or v_affected_count > 0;

    insert into public.share_link_resources as existing_resource (
      user_id,
      share_link_id,
      resource_id,
      public_label,
      can_download,
      display_order
    )
    select
      v_user_id,
      p_link_id,
      r.resource_id,
      r.public_label,
      r.can_download,
      r.display_order
    from unnest(
      v_resource_ids,
      v_resource_labels,
      v_resource_can_download_flags,
      v_resource_display_orders
    ) as r(resource_id, public_label, can_download, display_order)
    on conflict (share_link_id, resource_id) do update
      set
        public_label = excluded.public_label,
        can_download = excluded.can_download,
        display_order = excluded.display_order
      where (existing_resource.public_label, existing_resource.can_download, existing_resource.display_order)
        is distinct from (excluded.public_label, excluded.can_download, excluded.display_order);
    get diagnostics v_affected_count = row_count;
    v_content_changed := v_content_changed or v_affected_count > 0;

    if (
      select count(*)
        from public.share_link_resources
        where share_link_id = p_link_id and user_id = v_user_id
    ) <> cardinality(v_resource_ids) then
      raise exception using errcode = 'P0001', message = 'RESOURCE_SET_VERIFICATION_FAILED';
    end if;
  end if;

  -- =======================================================
  -- Update-publication sub-operation. Mandatory order: retire the
  -- existing current row(s) BEFORE inserting the new one, because
  -- share_link_updates_current_version_unique_idx (a partial unique
  -- index on share_link_id where is_current) rejects two simultaneous
  -- current rows for the same link. Never edits an existing published
  -- row's immutable body/version/published_at -- only is_current changes
  -- on the retired row, matching enforce_share_link_update_integrity's
  -- own allowance exactly.
  -- =======================================================

  if p_publish_update is not null then
    update public.share_link_updates
      set is_current = false
      where share_link_id = p_link_id
        and is_current;

    select coalesce(max(version), 0) + 1
      into v_next_version
      from public.share_link_updates
      where share_link_id = p_link_id;

    insert into public.share_link_updates (
      user_id,
      share_link_id,
      body,
      version,
      published_at,
      created_by,
      is_current
    ) values (
      v_user_id,
      p_link_id,
      v_publish_body,
      v_next_version,
      v_now,
      v_user_id,
      true
    );

    get diagnostics v_publish_inserted_count = row_count;

    if v_publish_inserted_count <> 1 then
      raise exception using errcode = 'P0001', message = 'PUBLISH_UPDATE_INSERT_FAILED';
    end if;

    -- Each publication creates a new externally visible version.
    v_content_changed := true;
  end if;

  if v_settings_changed or v_content_changed then
    v_new_configuration_version := v_link_configuration_version + 1;

    update public.project_share_links
      set
        comments_enabled = case
          when v_has_comments_enabled then v_comments_enabled
          else comments_enabled
        end,
        client_facing_subtitle = case
          when v_has_client_facing_subtitle then v_client_facing_subtitle
          else client_facing_subtitle
        end,
        content_direction = case
          when v_has_content_direction then v_content_direction
          else content_direction
        end,
        title_visible = case
          when v_has_title_visible then v_title_visible
          else title_visible
        end,
        status_visible = case
          when v_has_status_visible then v_status_visible
          else status_visible
        end,
        target_date_visible = case
          when v_has_target_date_visible then v_target_date_visible
          else target_date_visible
        end,
        budget_visible = case when v_has_budget_visible then v_budget_visible else budget_visible end,
        updates_visible = case when v_has_updates_visible then v_updates_visible else updates_visible end,
        owner_display_name = case when v_has_owner_display_name then v_owner_display_name else owner_display_name end,
        tasks_visible = case when v_has_tasks_visible then v_tasks_visible else tasks_visible end,
        files_visible = case when v_has_files_visible then v_files_visible else files_visible end,
        configuration_version = v_new_configuration_version
      where id = p_link_id and user_id = v_user_id;
  end if;

  -- =======================================================
  -- Final committed state. currentUpdate always reflects the row that is
  -- current after every sub-operation above, whether or not this call
  -- itself published one.
  -- =======================================================

  v_current_update_version := null;
  v_current_update_published_at := null;

  select update_row.version, update_row.published_at
    into v_current_update_version, v_current_update_published_at
    from public.share_link_updates as update_row
    where update_row.share_link_id = p_link_id
      and update_row.is_current;

  select coalesce(
      jsonb_agg(
        final_task.subtask_id::text
        order by final_task.display_order, final_task.subtask_id
      ),
      '[]'::jsonb
    )
    into v_result_task_ids
    from public.share_link_tasks as final_task
    where final_task.share_link_id = p_link_id
      and final_task.user_id = v_user_id;

  select coalesce(
      jsonb_agg(
        final_resource.resource_id::text
        order by final_resource.display_order, final_resource.resource_id
      ),
      '[]'::jsonb
    )
    into v_result_resource_ids
    from public.share_link_resources as final_resource
    where final_resource.share_link_id = p_link_id
      and final_resource.user_id = v_user_id;

  return jsonb_build_object(
    'linkId', p_link_id,
    'configurationVersion', v_new_configuration_version,
    'taskIds', v_result_task_ids,
    'resourceIds', v_result_resource_ids,
    'currentUpdate', case
      when v_current_update_version is null then null
      else jsonb_build_object(
        'version', v_current_update_version,
        'publishedAt', v_current_update_published_at
      )
    end
  );
end;
$$;

revoke execute on function public.save_share_configuration(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.save_share_configuration(uuid, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- Keep the one-argument contract intact for older deployed code.
create function public.get_share_link_management_state(p_project_id uuid, p_include_presentation boolean)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  result jsonb := public.get_share_link_management_state(p_project_id);
  presentation jsonb;
begin
  if not coalesce(p_include_presentation, false) or result->'link' = 'null'::jsonb then
    return result;
  end if;

  select jsonb_build_object(
    'budgetVisible', link.budget_visible,
    'updatesVisible', link.updates_visible,
    'tasksVisible', link.tasks_visible,
    'filesVisible', link.files_visible,
    'ownerDisplayName', link.owner_display_name
  ) into strict presentation
  from public.project_share_links as link
  where link.id = (result->'link'->>'id')::uuid
    and link.user_id = auth.uid()
    and link.project_id = p_project_id;

  return jsonb_set(result, '{link}', (result->'link') || presentation);
end;
$$;
revoke execute on function public.get_share_link_management_state(uuid, boolean) from public, anon, service_role;
grant execute on function public.get_share_link_management_state(uuid, boolean) to authenticated;

-- Sample only verified public projection reads. No session or visitor identity is retained.
create function public.record_client_share_view(p_link_id uuid, p_session_digest text)
returns void
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  update public.project_share_links as link
  set last_viewed_at = statement_timestamp()
  where link.id = p_link_id
    and link.state = 'active'
    and link.revoked_at is null
    and (link.expires_at is null or link.expires_at > statement_timestamp())
    and (link.last_viewed_at is null or link.last_viewed_at < statement_timestamp() - interval '30 seconds')
    and exists (
      select 1 from public.projects as project
      where project.id = link.project_id and project.user_id = link.user_id and project.deleted_at is null
    )
    and exists (
      select 1
      from public.share_browser_sessions as session
      join public.share_session_grants as grant_row on grant_row.browser_session_id = session.id
      where session.session_digest = p_session_digest and session.digest_version = 1
        and session.revoked_at is null and session.expires_at > statement_timestamp()
        and grant_row.share_link_id = link.id and grant_row.revoked_at is null
        and grant_row.expires_at > statement_timestamp()
        and grant_row.granted_access_epoch = link.access_epoch
        and grant_row.granted_pin_epoch = link.pin_epoch
        and (link.pin_hash is null or grant_row.pin_verified_at is not null)
    );
$$;
revoke execute on function public.record_client_share_view(uuid, text) from public, anon, authenticated;
grant execute on function public.record_client_share_view(uuid, text) to service_role;
