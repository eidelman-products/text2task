REVOKE ALL PRIVILEGES ON TABLE public.users FROM PUBLIC, anon;

-- The billing subscription route still reads the caller's row through RLS.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.users FROM authenticated;

DROP POLICY "Users can insert their own row" ON public.users;
DROP POLICY "Users can update their own row" ON public.users;
