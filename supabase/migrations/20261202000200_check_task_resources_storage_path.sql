ALTER TABLE public.task_resources
  ADD CONSTRAINT task_resources_storage_path_owner_scope_check
  CHECK (
    storage_path IS NULL
    OR (
      starts_with(storage_path COLLATE "C", user_id::text || '/')
      AND strpos(storage_path, chr(92)) = 0
      AND storage_path COLLATE "C" !~ '(^|/)[.]{1,2}(/|$)|//|/$'
      AND storage_path COLLATE "C" !~* '%(2e|2f|5c)'
      AND storage_path COLLATE "C" !~ U&'[\0001-\001F\007F-\009F]'
    )
  ) NOT VALID;
