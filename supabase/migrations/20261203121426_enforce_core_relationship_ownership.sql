-- Retain the original single-column FKs. The ownership FKs match their
-- delete actions and clear only the nullable reference on SET NULL.
ALTER TABLE public.clients ADD CONSTRAINT clients_id_user_id_key UNIQUE (id, user_id);
ALTER TABLE public.projects ADD CONSTRAINT projects_id_user_id_key UNIQUE (id, user_id);
ALTER TABLE public.tasks ADD CONSTRAINT tasks_id_user_id_key UNIQUE (id, user_id);
ALTER TABLE public.project_updates ADD CONSTRAINT project_updates_id_user_id_key UNIQUE (id, user_id);
ALTER TABLE public.project_update_items ADD CONSTRAINT project_update_items_id_user_id_key UNIQUE (id, user_id);

ALTER TABLE public.projects
  ADD CONSTRAINT projects_client_owner_fk FOREIGN KEY (client_id, user_id)
    REFERENCES public.clients (id, user_id) ON DELETE SET NULL (client_id) NOT VALID;

ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_client_owner_fk FOREIGN KEY (client_id, user_id)
    REFERENCES public.clients (id, user_id) ON DELETE SET NULL (client_id) NOT VALID,
  ADD CONSTRAINT tasks_project_owner_fk FOREIGN KEY (project_id, user_id)
    REFERENCES public.projects (id, user_id) ON DELETE SET NULL (project_id) NOT VALID;

ALTER TABLE public.task_resources
  ADD CONSTRAINT task_resources_project_owner_fk FOREIGN KEY (project_id, user_id)
    REFERENCES public.projects (id, user_id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT task_resources_task_owner_fk FOREIGN KEY (task_id, user_id)
    REFERENCES public.tasks (id, user_id) ON DELETE CASCADE NOT VALID;

ALTER TABLE public.calendar_events
  ADD CONSTRAINT calendar_events_client_owner_fk FOREIGN KEY (client_id, user_id)
    REFERENCES public.clients (id, user_id) ON DELETE SET NULL (client_id) NOT VALID,
  ADD CONSTRAINT calendar_events_project_owner_fk FOREIGN KEY (project_id, user_id)
    REFERENCES public.projects (id, user_id) ON DELETE SET NULL (project_id) NOT VALID;

ALTER TABLE public.project_updates
  ADD CONSTRAINT project_updates_client_owner_fk FOREIGN KEY (client_id, user_id)
    REFERENCES public.clients (id, user_id) ON DELETE SET NULL (client_id) NOT VALID,
  ADD CONSTRAINT project_updates_project_owner_fk FOREIGN KEY (project_id, user_id)
    REFERENCES public.projects (id, user_id) ON DELETE CASCADE NOT VALID;

ALTER TABLE public.project_update_items
  ADD CONSTRAINT project_update_items_project_owner_fk FOREIGN KEY (project_id, user_id)
    REFERENCES public.projects (id, user_id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT project_update_items_update_owner_fk FOREIGN KEY (project_update_id, user_id)
    REFERENCES public.project_updates (id, user_id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT project_update_items_target_task_owner_fk FOREIGN KEY (target_task_id, user_id)
    REFERENCES public.tasks (id, user_id) ON DELETE SET NULL (target_task_id) NOT VALID;

ALTER TABLE public.project_timeline_events
  ADD CONSTRAINT project_timeline_events_project_owner_fk FOREIGN KEY (project_id, user_id)
    REFERENCES public.projects (id, user_id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT project_timeline_events_source_item_owner_fk FOREIGN KEY (source_item_id, user_id)
    REFERENCES public.project_update_items (id, user_id) ON DELETE SET NULL (source_item_id) NOT VALID,
  ADD CONSTRAINT project_timeline_events_source_update_owner_fk FOREIGN KEY (source_update_id, user_id)
    REFERENCES public.project_updates (id, user_id) ON DELETE SET NULL (source_update_id) NOT VALID,
  ADD CONSTRAINT project_timeline_events_target_task_owner_fk FOREIGN KEY (target_task_id, user_id)
    REFERENCES public.tasks (id, user_id) ON DELETE SET NULL (target_task_id) NOT VALID;
