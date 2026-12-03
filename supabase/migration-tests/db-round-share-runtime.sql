-- Run on a disposable database after applying the migrations.
BEGIN;

DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  project_id uuid := gen_random_uuid();
  link_id uuid := gen_random_uuid();
  resource_id uuid := gen_random_uuid();
  client_id uuid := gen_random_uuid();
  task_id bigint;
  tasks jsonb;
  resources jsonb;
  result jsonb;
  version int;
BEGIN
  INSERT INTO auth.users (id) VALUES (owner_id);
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  INSERT INTO public.clients (id, user_id, name) VALUES (client_id, owner_id, 'Fixture client');
  INSERT INTO public.projects (id, user_id, client_id) VALUES (project_id, owner_id, client_id);
  INSERT INTO public.tasks (user_id, project_id, client_id) VALUES (owner_id, project_id, client_id) RETURNING id INTO task_id;
  INSERT INTO public.task_resources (id, user_id, project_id, task_id, title)
    VALUES (resource_id, owner_id, project_id, task_id, 'Fixture file');
  INSERT INTO public.project_share_links (id, user_id, project_id, public_id)
    VALUES (link_id, owner_id, project_id, replace(gen_random_uuid()::text, '-', ''))
    RETURNING configuration_version INTO version;

  tasks := jsonb_build_array(jsonb_build_object('subtaskId', task_id::text,
    'publicGroup', 'coming_up', 'waitingForClientFeedback', false, 'displayOrder', 0));
  resources := jsonb_build_array(jsonb_build_object('resourceId', resource_id::text,
    'publicLabel', 'Fixture file', 'canDownload', false, 'displayOrder', 0));

  result := public.save_share_configuration(link_id, NULL, tasks, NULL, NULL);
  IF (result->>'configurationVersion')::int IS DISTINCT FROM version + 1 THEN
    RAISE EXCEPTION 'Task-only change did not bump once';
  END IF;

  result := public.save_share_configuration(link_id, NULL, tasks, resources, NULL);
  IF (result->>'configurationVersion')::int IS DISTINCT FROM version + 2 THEN
    RAISE EXCEPTION 'Resource-only change did not bump once';
  END IF;

  result := public.save_share_configuration(link_id, NULL, tasks, resources, NULL);
  IF (result->>'configurationVersion')::int IS DISTINCT FROM version + 2 THEN
    RAISE EXCEPTION 'Identical mappings bumped';
  END IF;

  result := public.save_share_configuration(link_id, NULL, NULL, NULL, '{"body":"Fixture update"}');
  IF (result->>'configurationVersion')::int IS DISTINCT FROM version + 3
     OR (result#>>'{currentUpdate,version}')::int IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Publication-only change did not bump once';
  END IF;

  tasks := jsonb_set(tasks, '{0,waitingForClientFeedback}', 'true');
  resources := jsonb_set(resources, '{0,canDownload}', 'true');
  result := public.save_share_configuration(link_id, '{"titleVisible":true}', tasks,
    resources, '{"body":"Fixture revision"}');
  IF (result->>'configurationVersion')::int IS DISTINCT FROM version + 4
     OR (result#>>'{currentUpdate,version}')::int IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Combined effective changes did not bump exactly once';
  END IF;

  result := public.save_share_configuration(link_id, NULL, '[]', '[]', NULL);
  IF (result->>'configurationVersion')::int IS DISTINCT FROM version + 5
     OR result->'taskIds' IS DISTINCT FROM '[]'::jsonb OR result->'resourceIds' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Removing mappings did not bump exactly once';
  END IF;

  DELETE FROM public.clients AS c WHERE c.id = client_id;
  IF NOT EXISTS (SELECT 1 FROM public.tasks AS t WHERE t.id = task_id AND t.user_id = owner_id AND t.client_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.projects AS p WHERE p.id = project_id AND p.user_id = owner_id AND p.client_id IS NULL) THEN
    RAISE EXCEPTION 'ON DELETE SET NULL failed to preserve ownership';
  END IF;
END;
$test$;

ROLLBACK;
