REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON ALL TABLES IN SCHEMA public FROM authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLES FROM authenticated;

REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.gmail_oauth_tokens, public.billing_subscriptions,
  public.scan_jobs, public.scan_results, public.scan_snapshots
  FROM authenticated;

-- The authenticated server reads history and inserts audit events.
REVOKE UPDATE, DELETE ON TABLE public.project_timeline_events FROM authenticated;

-- The owner reads the base table with a fixed projection and predicate.
-- An invoker view would require granting the caller the base privileges we revoke.
CREATE VIEW public.public_customer_stories
WITH (security_invoker = false, security_barrier = true) AS
SELECT id, display_name, role_or_business_type, feedback_text,
       is_featured, approved_at, created_at
FROM public.customer_stories
WHERE public_permission = true AND is_approved = true;

ALTER VIEW public.public_customer_stories OWNER TO postgres;
REVOKE ALL PRIVILEGES ON TABLE public.public_customer_stories FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.public_customer_stories TO anon;
